// Called by the sign-up page (web/). Checks the form, remembers it as a pending sign-up (with only a
// bcrypt hash of the password), and returns the link to Stripe's hosted payment page.
// Nothing becomes an organization or an account here: that happens in stripe-webhook, after payment.
//
// Deploy WITHOUT the JWT check (visitors are not signed in):
//   supabase functions deploy create-checkout --no-verify-jwt
import Stripe from "npm:stripe@18";
import bcrypt from "npm:bcryptjs@2";
import { preflight, reply, serviceClient } from "../_shared/http.ts";
import { EMAIL_RE, USERNAME_RE, isReserved, normalizeUsername, passwordProblem, slugify } from "../_shared/rules.ts";

const MAX_SEATS = 500;
const PER_IP_PER_HOUR = 6;

Deno.serve(async (req) => {
  const strict = true;
  if (req.method === "OPTIONS") return preflight(req, strict);
  if (req.method !== "POST") return reply(req, { error: "Use POST." }, 405, strict);

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  const price = Deno.env.get("STRIPE_PRICE_ID");
  const site = Deno.env.get("SITE_URL");
  if (!stripeKey || !price || !site) return reply(req, { error: "Payments are not set up yet." }, 503, strict);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return reply(req, { error: "Bad request." }, 400, strict); }

  const orgName = String(b.org_name ?? "").trim();
  const fullName = String(b.full_name ?? "").trim();
  const username = normalizeUsername(b.username);
  const password = String(b.password ?? "");
  const email = String(b.billing_email ?? "").trim().toLowerCase();
  const seats = Math.floor(Number(b.seats));

  // The page checks these too; this is the check that counts.
  const field = (name: string, error: string) => reply(req, { error, field: name }, 400, strict);
  if (orgName.length < 2 || orgName.length > 80) return field("org_name", "Organization name: 2 to 80 characters.");
  if (fullName.length < 2 || fullName.length > 80) return field("full_name", "Your name: 2 to 80 characters.");
  if (!USERNAME_RE.test(username)) return field("username", "Username: 3 to 30 letters, digits, dots, dashes or underscores.");
  if (isReserved(username)) return field("username", "That username is not available.");
  const problem = passwordProblem(password, username);
  if (problem) return field("password", problem);
  if (!EMAIL_RE.test(email)) return field("billing_email", "Enter a valid email for receipts.");
  if (!Number.isFinite(seats) || seats < 1 || seats > MAX_SEATS) return field("seats", `Seats: 1 to ${MAX_SEATS}.`);

  const db = serviceClient();
  const since = new Date(Date.now() - 48 * 3600_000).toISOString();

  // Slow down anyone filling the table with unpaid sign-ups.
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || null;
  if (ip) {
    const { count } = await db.from("pending_signups").select("id", { count: "exact", head: true })
      .eq("ip", ip).gt("created_at", new Date(Date.now() - 3600_000).toISOString());
    if ((count ?? 0) >= PER_IP_PER_HOUR) return reply(req, { error: "Too many attempts. Try again in an hour." }, 429, strict);
  }

  // Username free? (Final say is the unique index when the account is created.)
  const [taken, reserved] = await Promise.all([
    db.from("profiles").select("id", { head: true, count: "exact" }).eq("username", username),
    db.from("pending_signups").select("id", { head: true, count: "exact" }).eq("username", username).gt("created_at", since),
  ]);
  if ((taken.count ?? 0) + (reserved.count ?? 0) > 0) return field("username", "That username is taken. Choose another.");

  // Organization code: slug of the name, with a number added if it exists.
  let slug = slugify(orgName);
  for (let n = 2; n < 50; n++) {
    const [o, p] = await Promise.all([
      db.from("organizations").select("id", { head: true, count: "exact" }).eq("slug", slug),
      db.from("pending_signups").select("id", { head: true, count: "exact" }).eq("org_slug", slug).gt("created_at", since),
    ]);
    if ((o.count ?? 0) + (p.count ?? 0) === 0) break;
    slug = `${slugify(orgName).slice(0, 36)}-${n}`;
  }

  const { data: pending, error: pendingErr } = await db.from("pending_signups").insert({
    org_name: orgName, org_slug: slug, full_name: fullName, username,
    password_hash: bcrypt.hashSync(password, 10), billing_email: email, seats, ip,
  }).select("id").single();
  if (pendingErr || !pending) {
    console.error("pending_signups insert failed", pendingErr);
    return reply(req, { error: "Could not start the payment. Try again." }, 500, strict);
  }

  try {
    const stripe = new Stripe(stripeKey, { httpClient: Stripe.createFetchHttpClient() });
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price, quantity: seats, adjustable_quantity: { enabled: true, minimum: 1, maximum: MAX_SEATS } }],
      customer_email: email,
      client_reference_id: pending.id,
      metadata: { pending_id: pending.id },
      subscription_data: { metadata: { pending_id: pending.id } },
      success_url: `${site}/success.html`,
      cancel_url: `${site}/cancelled.html`,
    });
    await db.from("pending_signups").update({ stripe_session_id: session.id }).eq("id", pending.id);
    return reply(req, { url: session.url }, 200, strict);
  } catch (e) {
    console.error("Stripe checkout failed", e);
    await db.from("pending_signups").delete().eq("id", pending.id);
    return reply(req, { error: "Could not start the payment. Try again." }, 502, strict);
  }
});

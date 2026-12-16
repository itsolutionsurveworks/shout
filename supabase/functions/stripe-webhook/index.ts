// Stripe calls this after something happens to a payment. This is what creates an organization:
// only a verified "checkout.session.completed" does it, never the browser coming back to the success page.
//
// Deploy WITHOUT the JWT check (Stripe has no Supabase login; the signature below is the protection):
//   supabase functions deploy stripe-webhook --no-verify-jwt
// Then add https://<project>.supabase.co/functions/v1/stripe-webhook as a webhook endpoint in Stripe with
// these events: checkout.session.completed, checkout.session.expired, customer.subscription.updated,
// customer.subscription.deleted, invoice.paid, invoice.payment_failed.
import Stripe from "npm:stripe@18";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { serviceClient } from "../_shared/http.ts";
import { loginEmail } from "../_shared/rules.ts";
import { placeAccount } from "../_shared/accounts.ts";

const GRACE_DAYS = 7; // a failed payment keeps shouting on for this long

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY") ?? "", { httpClient: Stripe.createFetchHttpClient() });
const crypto_ = Stripe.createSubtleCryptoProvider();

const iso = (unix?: number | null) => (unix ? new Date(unix * 1000).toISOString() : null);

// The renewal date moved from the subscription to its items in newer Stripe API versions.
// deno-lint-ignore no-explicit-any
const periodEnd = (sub: any) => iso(sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end);

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Use POST", { status: 405 });
  const secret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  const signature = req.headers.get("stripe-signature");
  if (!secret || !signature) return new Response("Missing signature", { status: 400 });

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(await req.text(), signature, secret, undefined, crypto_);
  } catch (e) {
    console.warn("Rejected webhook: bad signature", (e as Error).message);
    return new Response("Bad signature", { status: 400 });
  }

  const db = serviceClient();

  // Seen before? A finished event is acknowledged without doing anything again.
  const { data: seen } = await db.from("stripe_events").select("processed_at").eq("id", event.id).maybeSingle();
  if (seen?.processed_at) return new Response("Already handled", { status: 200 });
  if (!seen) await db.from("stripe_events").insert({ id: event.id, type: event.type });

  try {
    await handle(db, event);
  } catch (e) {
    // A 500 makes Stripe try again later; nothing was marked as handled.
    console.error(`Webhook ${event.type} ${event.id} failed`, e);
    return new Response("Failed", { status: 500 });
  }
  await db.from("stripe_events").update({ processed_at: new Date().toISOString() }).eq("id", event.id);
  return new Response("OK", { status: 200 });
});

async function handle(db: SupabaseClient, event: Stripe.Event) {
  // deno-lint-ignore no-explicit-any
  const obj = event.data.object as any;
  switch (event.type) {
    case "checkout.session.completed": return await checkoutCompleted(db, obj);
    case "checkout.session.expired": {
      const id = obj.client_reference_id ?? obj.metadata?.pending_id;
      if (id) await db.from("pending_signups").delete().eq("id", id);
      return;
    }
    case "customer.subscription.updated": return await subscriptionChanged(db, obj);
    case "customer.subscription.deleted": return await setStatus(db, { sub: obj.id }, "canceled");
    case "invoice.paid": return await setStatus(db, { customer: obj.customer }, "active");
    case "invoice.payment_failed": return await setStatus(db, { customer: obj.customer }, "past_due");
    default: return; // an event we did not ask for
  }
}

// ---- A paid checkout: create the organization and its creator ----
// deno-lint-ignore no-explicit-any
async function checkoutCompleted(db: SupabaseClient, session: any) {
  if (session.mode !== "subscription") return;
  if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") {
    console.warn("Checkout completed but not paid", session.id, session.payment_status);
    return;
  }

  // Already set up for this customer (a retry after a partial failure that finished)?
  const { data: existing } = await db.from("billing_accounts").select("org_id")
    .eq("stripe_customer_id", session.customer).maybeSingle();
  if (existing) return;

  const pendingId = session.client_reference_id ?? session.metadata?.pending_id;
  const { data: pending } = pendingId
    ? await db.from("pending_signups").select("*").eq("id", pendingId).maybeSingle()
    : { data: null };
  if (!pending) {
    // Money was taken but there is nothing to build from. Needs a person: refund or create by hand.
    console.error("ORPHAN PAYMENT: no pending sign-up for session", session.id, "customer", session.customer);
    return;
  }

  // deno-lint-ignore no-explicit-any
  const sub: any = await stripe.subscriptions.retrieve(session.subscription);
  const seats = sub.items?.data?.[0]?.quantity ?? pending.seats;

  const orgId = crypto.randomUUID();
  const { error: orgErr } = await db.from("organizations").insert({
    id: orgId, name: pending.org_name, slug: pending.org_slug, plan_key: "team",
    seat_limit_override: seats, status: "active", billing_email: pending.billing_email,
  });
  if (orgErr) throw orgErr;

  try {
    const { error: billErr } = await db.from("billing_accounts").insert({
      org_id: orgId, stripe_customer_id: session.customer, stripe_subscription_id: session.subscription,
      quantity: seats, current_period_end: periodEnd(sub), cancel_at_period_end: !!sub.cancel_at_period_end,
    });
    if (billErr) throw billErr;

    // The creator signs in with the username and password chosen in the app.
    // The account is made locked (email not confirmed) and unlocked only once it is in its organization: the
    // app is already trying to sign in, and must not get in half-way, as a receiver with no organization.
    // password_hash: Supabase Auth takes a ready-made bcrypt hash, so no password is ever stored or handled here.
    const { data: made, error: userErr } = await db.auth.admin.createUser({
      email: loginEmail(pending.username),
      password_hash: pending.password_hash,
      email_confirm: false,
      user_metadata: { full_name: pending.full_name },
      // deno-lint-ignore no-explicit-any
    } as any);
    if (userErr || !made.user) throw userErr ?? new Error("No user returned");

    // Make them the creator of the new organization (the profile is first made as a plain receiver).
    const placeErr = await placeAccount(db, made.user.id, { org_id: orgId, role: "owner", username: pending.username });
    if (placeErr) throw new Error(`Could not place the creator account: ${placeErr}`);

    await db.from("organizations").update({ created_by: made.user.id }).eq("id", orgId);

    const { error: unlockErr } = await db.auth.admin.updateUserById(made.user.id, { email_confirm: true });
    if (unlockErr) {
      await db.auth.admin.deleteUser(made.user.id); // the retry makes it again
      throw unlockErr;
    }
    await db.from("pending_signups").delete().eq("id", pending.id);
  } catch (e) {
    // Leave nothing half-built, so the retry starts clean.
    await db.from("organizations").delete().eq("id", orgId);
    throw e;
  }
}

// ---- The subscription changed (seats, renewal, state) ----
// deno-lint-ignore no-explicit-any
async function subscriptionChanged(db: SupabaseClient, sub: any) {
  const { data: bill } = await db.from("billing_accounts").select("org_id").eq("stripe_subscription_id", sub.id).maybeSingle();
  if (!bill) return; // the checkout event has not been handled yet; it reads the current state itself

  const seats = sub.items?.data?.[0]?.quantity ?? null;
  await db.from("billing_accounts").update({
    quantity: seats, current_period_end: periodEnd(sub), cancel_at_period_end: !!sub.cancel_at_period_end,
  }).eq("org_id", bill.org_id);
  if (seats) await db.from("organizations").update({ seat_limit_override: seats }).eq("id", bill.org_id);

  const status = sub.status === "canceled" || sub.status === "incomplete_expired" ? "canceled"
    : sub.status === "past_due" || sub.status === "unpaid" ? "past_due" : "active";
  await setStatus(db, { sub: sub.id }, status);
}

// ---- Organization state: active, past_due (with a grace period) or canceled ----
async function setStatus(
  db: SupabaseClient,
  by: { sub?: string; customer?: string },
  status: "active" | "past_due" | "canceled",
) {
  const q = db.from("billing_accounts").select("org_id");
  const { data: bill } = await (by.sub ? q.eq("stripe_subscription_id", by.sub) : q.eq("stripe_customer_id", by.customer!)).maybeSingle();
  if (!bill) return;

  const { data: org } = await db.from("organizations").select("status, grace_ends_at").eq("id", bill.org_id).single();
  if (!org) return;
  // A late invoice for a canceled subscription must not switch the organization back on.
  if (by.customer && org.status === "canceled") return;

  let grace: string | null = null;
  if (status === "past_due") {
    // A second failed attempt must not extend the grace period.
    grace = org.status === "past_due" && org.grace_ends_at
      ? org.grace_ends_at
      : new Date(Date.now() + GRACE_DAYS * 86400_000).toISOString();
  }
  await db.from("organizations").update({ status, grace_ends_at: grace }).eq("id", bill.org_id);
}

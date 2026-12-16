// The sign-in page's "Join with a code". Nobody is signed in yet, so everything is checked here.
//   check  {code}                                   whose code it is: { org_name }
//   join   {code, full_name, username, password}    makes their account in that organization, as a receiver
// A refusal is { error, field }, where field is the box it belongs to.
//
// Deploy WITHOUT the JWT check:  supabase functions deploy join-org --no-verify-jwt
import { preflight, reply, serviceClient } from "../_shared/http.ts";
import { closed, placeAccount, seatsLeft, usernameTaken } from "../_shared/accounts.ts";
import { USERNAME_RE, isReserved, loginEmail, normalizeCode, normalizeUsername, passwordProblem } from "../_shared/rules.ts";

// Wrong codes allowed per network per hour. Right codes are never counted: an office shares one address.
const MISSES_PER_HOUR = 20;

Deno.serve(async (req) => {
  const strict = true; // only the app
  if (req.method === "OPTIONS") return preflight(req, strict);
  if (req.method !== "POST") return reply(req, { error: "Use POST." }, 405, strict);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return reply(req, { error: "Bad request." }, 400, strict); }
  if (b.action !== "check" && b.action !== "join") return reply(req, { error: "Unknown action." }, 400, strict);

  const field = (name: string, error: string, status = 400) => reply(req, { error, field: name }, status, strict);
  const db = serviceClient();

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const { count: misses, error: missErr } = await db.from("join_misses").select("id", { count: "exact", head: true })
    .eq("ip", ip).gt("at", new Date(Date.now() - 3600_000).toISOString());
  if (missErr) { console.error("join_misses unreadable", missErr.message); return reply(req, { error: "Joining is not set up yet." }, 503, strict); }
  if ((misses ?? 0) >= MISSES_PER_HOUR) return field("code", "Too many wrong codes. Try again in an hour.", 429);

  const code = normalizeCode(b.code);
  const { data: invite } = code.length === 8
    ? await db.from("invite_codes").select("org_id, expires_at, organizations(name, status, suspended_at, grace_ends_at)").eq("code", code).maybeSingle()
    : { data: null };
  if (!invite || (invite.expires_at && new Date(invite.expires_at) <= new Date())) {
    await db.from("join_misses").insert({ ip });
    await db.from("join_misses").delete().lt("at", new Date(Date.now() - 24 * 3600_000).toISOString());
    return field("code", "That code doesn't work. Ask your admin for a new one.");
  }

  // deno-lint-ignore no-explicit-any
  const org = invite.organizations as any;
  const full = () => field("code", `${org.name} is full. Tell your admin.`, 409);
  if (closed(org)) return field("code", `${org.name} can't take new people right now. Tell your admin.`, 403);
  if (await seatsLeft(db, invite.org_id) === 0) return full();
  if (b.action === "check") return reply(req, { org_name: org.name }, 200, strict);

  const fullName = String(b.full_name ?? "").trim();
  const username = normalizeUsername(b.username);
  const password = String(b.password ?? "");
  if (fullName.length < 2 || fullName.length > 80) return field("full_name", "Your name: 2 to 80 characters.");
  if (!USERNAME_RE.test(username)) return field("username", "Username: 3 to 30 letters, digits, dots, dashes or underscores.");
  if (isReserved(username)) return field("username", "That username is not available.");
  const problem = passwordProblem(password, username);
  if (problem) return field("password", problem);
  const taken = () => field("username", "That username is taken.", 409);
  if (await usernameTaken(db, username)) return taken();

  const failed = () => reply(req, { error: "Could not create your account. Try again." }, 500, strict);
  const { data: made, error } = await db.auth.admin.createUser({
    email: loginEmail(username),
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName, department: "Unassigned" },
  });
  if (error || !made.user) {
    // Two people can pick the same username in the same moment; the database lets only one through.
    if (/already|exists|registered/i.test(error?.message ?? "") || await usernameTaken(db, username)) return taken();
    console.error("createUser failed", username, error?.message);
    return failed();
  }
  // Noted before they are placed, so it is there when the creator's app sees them arrive. If placing fails
  // the account is removed, and the note with it.
  const { error: noteErr } = await db.from("invite_joins").insert({ user_id: made.user.id, org_id: invite.org_id });
  if (noteErr) console.error("invite_joins insert failed", noteErr.message); // they still get in; only the list misses them
  const placeErr = await placeAccount(db, made.user.id, { org_id: invite.org_id, role: "receiver", username });
  if (placeErr) {
    if (/seat limit/i.test(placeErr)) return full(); // someone else took the last seat
    console.error("placeAccount failed", username, placeErr);
    return failed();
  }
  return reply(req, { ok: true }, 200, strict);
});

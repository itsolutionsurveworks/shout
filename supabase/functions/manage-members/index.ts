// The creator's Members tool talks to this. Creating and removing sign-ins needs the service-role key,
// which must never be in the app, so it happens here.
//   create          make accounts from a list of names (usernames chosen in the app's preview)
//   reset_password  new generated password for one person
//   set_active      deactivate / reactivate one person (blocks sign-in, keeps their history)
//   delete          remove one person's account for good
// Only the creator of an organization (or a developer, in their own) may call it, and only on their own people.
//
// Deploy with the normal JWT check:  supabase functions deploy manage-members
import { caller, mayManage, preflight, reply, type Caller } from "../_shared/http.ts";
import { USERNAME_RE, isReserved, loginEmail, normalizeUsername } from "../_shared/rules.ts";
import { makePassword } from "../_shared/passwords.ts";
import { placeAccount } from "../_shared/accounts.ts";

const MAX_PER_CALL = 30;
const ROLES = new Set(["admin", "sender", "receiver"]); // a creator exists once per organization; developers are set by hand

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return preflight(req);
  if (req.method !== "POST") return reply(req, { error: "Use POST." }, 405);

  const who = await caller(req);
  if (!who) return reply(req, { error: "Sign in again." }, 401);
  if (!mayManage(who)) return reply(req, { error: "Only the creator of the organization can do this." }, 403);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return reply(req, { error: "Bad request." }, 400); }

  switch (b.action) {
    case "create": return await create(req, who, b.members);
    case "reset_password": return await resetPassword(req, who, String(b.user_id ?? ""));
    case "set_active": return await setActive(req, who, String(b.user_id ?? ""), b.active === true);
    case "delete": return await remove(req, who, String(b.user_id ?? ""));
    default: return reply(req, { error: "Unknown action." }, 400);
  }
});

// How many more people the plan allows right now. null = no limit.
async function seatsLeft(who: Caller): Promise<number | null> {
  const { data: org } = await who.admin.from("organizations").select("seat_limit_override, plans(seat_limit)").eq("id", who.orgId).single();
  // deno-lint-ignore no-explicit-any
  const limit = org?.seat_limit_override ?? (org as any)?.plans?.seat_limit ?? null;
  if (limit === null) return null;
  const { count } = await who.admin.from("profiles").select("id", { count: "exact", head: true }).eq("org_id", who.orgId);
  return Math.max(0, limit - (count ?? 0));
}

type Item = { full_name: string; username: string; role: string; department: string };
type Result = { index: number; full_name: string; username: string; password?: string; status: "created" | "taken" | "invalid" | "failed"; error?: string; profile?: unknown };

async function create(req: Request, who: Caller, raw: unknown) {
  if (!Array.isArray(raw) || raw.length === 0) return reply(req, { error: "Add at least one person." }, 400);
  if (raw.length > MAX_PER_CALL) return reply(req, { error: `Send at most ${MAX_PER_CALL} people at a time.` }, 400);

  const { data: org } = await who.admin.from("organizations").select("status").eq("id", who.orgId).single();
  if (org?.status === "canceled") return reply(req, { error: "This organization's plan is canceled. Renew it to add people." }, 402);

  const left = await seatsLeft(who);
  if (left !== null && raw.length > left) {
    return reply(req, { error: `Your plan has ${left} free seat${left === 1 ? "" : "s"}, and you are adding ${raw.length}. Add seats in Manage billing first.`, left }, 409);
  }

  const results: Result[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < raw.length; index++) {
    const r = raw[index] ?? {};
    const item: Item = {
      full_name: String(r.full_name ?? "").trim(),
      username: normalizeUsername(r.username),
      role: String(r.role ?? "receiver"),
      department: String(r.department ?? "").trim().slice(0, 60) || "Unassigned",
    };
    const base = { index, full_name: item.full_name, username: item.username };
    const invalid = (error: string) => results.push({ ...base, status: "invalid", error });

    if (item.full_name.length < 2 || item.full_name.length > 80) { invalid("Name must be 2 to 80 characters."); continue; }
    if (!USERNAME_RE.test(item.username) || isReserved(item.username)) { invalid("Username: 3 to 30 letters, digits, dots, dashes or underscores."); continue; }
    if (!ROLES.has(item.role)) { invalid("Role must be receiver, sender or admin."); continue; }
    if (seen.has(item.username)) { results.push({ ...base, status: "taken", error: "Used twice in this list." }); continue; }
    seen.add(item.username);

    const password = makePassword();
    const { data: made, error } = await who.admin.auth.admin.createUser({
      email: loginEmail(item.username),
      password,
      email_confirm: true,
      user_metadata: { full_name: item.full_name, department: item.department },
    });
    if (!error && made.user) {
      // Move the new account into this organization with its role (it starts as a plain receiver).
      const placeErr = await placeAccount(who.admin, made.user.id, { org_id: who.orgId!, role: item.role, username: item.username });
      if (!placeErr) {
        // The new row goes back with the answer, so the app can show the person at once.
        const { data: profile } = await who.admin.from("profiles").select("*").eq("id", made.user.id).maybeSingle();
        results.push({ ...base, status: "created", password, profile: profile ?? undefined });
        continue;
      }
      console.error("placeAccount failed", item.username, placeErr);
      results.push({ ...base, status: "failed", error: /seat limit/i.test(placeErr) ? "No seats left on your plan." : "Could not create this account." });
      continue;
    }
    if (error && /already|exists|registered/i.test(error.message)) results.push({ ...base, status: "taken", error: "That username is taken." });
    else { console.error("createUser failed", item.username, error?.message); results.push({ ...base, status: "failed", error: "Could not create this account." }); }
  }
  return reply(req, { results });
}

// The person must belong to the caller's organization, and is never the caller, a creator or a developer
// (unless the action is about the caller's own password).
async function target(who: Caller, userId: string, opts: { allowSelf?: boolean } = {}) {
  if (!userId) return { error: "Choose a person." as const };
  const { data: p } = await who.admin.from("profiles").select("id, username, role, org_id").eq("id", userId).maybeSingle();
  if (!p || p.org_id !== who.orgId) return { error: "That person is not in your organization." as const };
  if (p.id === who.id) return opts.allowSelf ? { p } : { error: "You can't do this to your own account." as const };
  if (p.role === "owner" || p.role === "developer") return { error: "That account can't be changed here." as const };
  return { p };
}

async function resetPassword(req: Request, who: Caller, userId: string) {
  const t = await target(who, userId, { allowSelf: true });
  if (!t.p) return reply(req, { error: t.error }, 400);
  const password = makePassword();
  const { error } = await who.admin.auth.admin.updateUserById(t.p.id, { password });
  if (error) { console.error("reset failed", error.message); return reply(req, { error: "Could not reset the password." }, 500); }
  return reply(req, { username: t.p.username, password });
}

async function setActive(req: Request, who: Caller, userId: string, active: boolean) {
  const t = await target(who, userId);
  if (!t.p) return reply(req, { error: t.error }, 400);
  const { error } = await who.admin.auth.admin.updateUserById(t.p.id, { ban_duration: active ? "none" : "876000h" });
  if (error) { console.error("ban failed", error.message); return reply(req, { error: "Could not change the account." }, 500); }
  await who.admin.from("profiles").update({ disabled: !active, is_online: false }).eq("id", t.p.id);
  return reply(req, { ok: true });
}

async function remove(req: Request, who: Caller, userId: string) {
  const t = await target(who, userId);
  if (!t.p) return reply(req, { error: t.error }, 400);
  // Their shouts and replies go with them (the database removes messages of a deleted account).
  const { error } = await who.admin.auth.admin.deleteUser(t.p.id);
  if (error) { console.error("delete failed", error.message); return reply(req, { error: "Could not delete the account." }, 500); }
  return reply(req, { ok: true });
}

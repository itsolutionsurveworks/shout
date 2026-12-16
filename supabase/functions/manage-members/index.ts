// The creator's Members tool talks to this. Creating and removing sign-ins needs the service-role key,
// which must never be in the app, so it happens here.
//   create          make accounts from a list of names (usernames chosen in the app's preview)
//   reset_password  new generated password for one person
//   set_active      deactivate / reactivate one person (blocks sign-in, keeps their history)
//   delete          remove one person's account for good
//   set_creator     hand the creator role to someone else
//   invite_get      the organization's invite code, when it ends, and who joined with one
//   invite_new      make a new code (the old one stops working)
//   invite_expiry   change when the code ends
//   invite_off      turn the code off
// The creator of an organization may call it, on their own people. A developer may call it for any
// organization (org_id), and what they do is recorded.
//
// Deploy with the normal JWT check:  supabase functions deploy manage-members
import { caller, mayManage, preflight, reply, type Caller } from "../_shared/http.ts";
import { USERNAME_RE, isReserved, loginEmail, normalizeUsername } from "../_shared/rules.ts";
import { makePassword } from "../_shared/passwords.ts";
import { placeAccount, seatsLeft } from "../_shared/accounts.ts";
import { getInvite, newInvite, setInviteExpiry, turnOffInvite } from "../_shared/invites.ts";
import { record } from "../_shared/record.ts";

const MAX_PER_CALL = 30;
const ROLES = new Set(["admin", "sender", "receiver"]); // a creator exists once per organization; developers are set by hand

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return preflight(req);
  if (req.method !== "POST") return reply(req, { error: "Use POST." }, 405);

  const signedIn = await caller(req);
  if (!signedIn) return reply(req, { error: "Sign in again." }, 401);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return reply(req, { error: "Bad request." }, 400); }

  // Only a developer may name another organization; anyone else's org_id is ignored.
  const who = signedIn.role === "developer" && typeof b.org_id === "string" && b.org_id
    ? { ...signedIn, orgId: b.org_id }
    : signedIn;
  if (!mayManage(who)) return reply(req, { error: "Only the creator of the organization can do this." }, 403);

  switch (b.action) {
    case "create": return await create(req, who, b.members);
    case "reset_password": return await resetPassword(req, who, String(b.user_id ?? ""));
    case "set_active": return await setActive(req, who, String(b.user_id ?? ""), b.active === true);
    case "delete": return await remove(req, who, String(b.user_id ?? ""));
    case "set_creator": return await setCreator(req, who, String(b.user_id ?? ""));
    case "invite_get": return await getInvite(req, who);
    case "invite_new": return await newInvite(req, who, b.expires_at);
    case "invite_expiry": return await setInviteExpiry(req, who, b.expires_at);
    case "invite_off": return await turnOffInvite(req, who);
    default: return reply(req, { error: "Unknown action." }, 400);
  }
});

type Item = { full_name: string; username: string; role: string; department: string };
type Result = { index: number; full_name: string; username: string; password?: string; status: "created" | "taken" | "invalid" | "failed"; error?: string; profile?: unknown };

async function create(req: Request, who: Caller, raw: unknown) {
  if (!Array.isArray(raw) || raw.length === 0) return reply(req, { error: "Add at least one person." }, 400);
  if (raw.length > MAX_PER_CALL) return reply(req, { error: `Send at most ${MAX_PER_CALL} people at a time.` }, 400);

  const { data: org } = await who.admin.from("organizations").select("status, suspended_at").eq("id", who.orgId).single();
  if (!org) return reply(req, { error: "That organization no longer exists." }, 404);
  if (org.suspended_at) return reply(req, { error: "This organization is suspended. People cannot be added until that is lifted." }, 403);
  if (org.status === "canceled") return reply(req, { error: "This organization's plan is canceled. Renew it to add people." }, 402);

  const left = await seatsLeft(who.admin, who.orgId!);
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
        if (who.role === "developer") await record(who.admin, who.id, "added a person", who.orgId, item.username);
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

// The person must belong to the organization being managed, and is never the caller or a developer (unless
// the action is about the caller's own password). Only a developer may act on the creator, and only where allowed.
async function target(who: Caller, userId: string, opts: { allowSelf?: boolean; allowCreator?: boolean } = {}) {
  if (!userId) return { error: "Choose a person." as const };
  const { data: p } = await who.admin.from("profiles").select("id, username, role, org_id").eq("id", userId).maybeSingle();
  if (!p || p.org_id !== who.orgId) return { error: "That person is not in your organization." as const };
  if (p.id === who.id) return opts.allowSelf ? { p } : { error: "You can't do this to your own account." as const };
  if (p.role === "developer") return { error: "That account can't be changed here." as const };
  if (p.role === "owner" && !(who.role === "developer" && opts.allowCreator)) {
    return { error: who.role === "developer" ? "Make someone else the creator first." : "That account can't be changed here." };
  }
  return { p };
}

async function resetPassword(req: Request, who: Caller, userId: string) {
  const t = await target(who, userId, { allowSelf: true, allowCreator: true });
  if (!t.p) return reply(req, { error: t.error }, 400);
  const password = makePassword();
  const { error } = await who.admin.auth.admin.updateUserById(t.p.id, { password });
  if (error) { console.error("reset failed", error.message); return reply(req, { error: "Could not reset the password." }, 500); }
  if (who.role === "developer") await record(who.admin, who.id, "reset a password", who.orgId, t.p.username);
  return reply(req, { username: t.p.username, password });
}

async function setActive(req: Request, who: Caller, userId: string, active: boolean) {
  const t = await target(who, userId, { allowCreator: true });
  if (!t.p) return reply(req, { error: t.error }, 400);
  const { error } = await who.admin.auth.admin.updateUserById(t.p.id, { ban_duration: active ? "none" : "876000h" });
  if (error) { console.error("ban failed", error.message); return reply(req, { error: "Could not change the account." }, 500); }
  await who.admin.from("profiles").update({ disabled: !active, is_online: false }).eq("id", t.p.id);
  if (who.role === "developer") await record(who.admin, who.id, active ? "reactivated a person" : "deactivated a person", who.orgId, t.p.username);
  return reply(req, { ok: true });
}

async function remove(req: Request, who: Caller, userId: string) {
  const t = await target(who, userId);
  if (!t.p) return reply(req, { error: t.error }, 400);
  // Their shouts and replies go with them (the database removes messages of a deleted account).
  const { error } = await who.admin.auth.admin.deleteUser(t.p.id);
  if (error) { console.error("delete failed", error.message); return reply(req, { error: "Could not delete the account." }, 500); }
  if (who.role === "developer") await record(who.admin, who.id, "deleted a person", who.orgId, t.p.username);
  return reply(req, { ok: true });
}

// The creator passes the role to one of their admins; a developer may give it to any active person.
// There is always exactly one creator: the old one becomes an admin.
async function setCreator(req: Request, who: Caller, userId: string) {
  const { data: p } = await who.admin.from("profiles").select("id, username, role, org_id, disabled").eq("id", userId).maybeSingle();
  if (!p || p.org_id !== who.orgId) return reply(req, { error: "That person is not in your organization." }, 400);
  if (p.role === "developer" || p.disabled) return reply(req, { error: "That account can't be the creator." }, 400);
  if (p.role === "owner") return reply(req, { ok: true });
  if (who.role !== "developer" && p.role !== "admin") return reply(req, { error: "Make them an admin first." }, 400);
  const { error } = await who.admin.rpc("set_org_owner", { p_org: who.orgId, p_user: userId });
  if (error) { console.error("set_org_owner failed", error.message); return reply(req, { error: "Could not change the creator." }, 500); }
  if (who.role === "developer") await record(who.admin, who.id, "changed the creator", who.orgId, p.username);
  return reply(req, { ok: true });
}

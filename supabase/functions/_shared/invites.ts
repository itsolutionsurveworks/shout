// The creator's side of invite codes (supabase/invite_codes.sql), called by manage-members after it has
// checked who is asking. The side of the person joining is the join-org function.
import { reply, type Caller } from "./http.ts";
import { closed } from "./accounts.ts";
import { makeCode } from "./passwords.ts";
import { record } from "./record.ts";

// The code (null when there is none), when it ends (null = no end date), and who got in with one.
async function answer(req: Request, who: Caller) {
  const [invite, joins] = await Promise.all([
    who.admin.from("invite_codes").select("code, expires_at").eq("org_id", who.orgId).maybeSingle(),
    who.admin.from("invite_joins").select("user_id, at, profiles!inner(full_name, username, org_id)")
      .eq("org_id", who.orgId).eq("profiles.org_id", who.orgId).order("at", { ascending: false }).limit(500),
  ]);
  if (invite.error || joins.error) {
    console.error("invite read failed", invite.error?.message ?? joins.error?.message);
    return reply(req, { error: "Could not read the invite code." }, 500);
  }
  // deno-lint-ignore no-explicit-any
  const joined = (joins.data as any[]).map((j) => ({ id: j.user_id, full_name: j.profiles.full_name, username: j.profiles.username, at: j.at }));
  return reply(req, { code: invite.data?.code ?? null, expires_at: invite.data?.expires_at ?? null, joined });
}

// null = no end date. Otherwise a moment that has not passed yet.
function endOf(raw: unknown): { at: string | null } | null {
  if (raw === null) return { at: null };
  const at = new Date(typeof raw === "string" ? raw : NaN);
  return at.getTime() > Date.now() ? { at: at.toISOString() } : null;
}

// A refusal when the code may not be made or kept going, otherwise null.
async function refusal(req: Request, who: Caller) {
  const { data: org } = await who.admin.from("organizations").select("status, suspended_at, grace_ends_at").eq("id", who.orgId).single();
  if (!org) return reply(req, { error: "That organization no longer exists." }, 404);
  if (closed(org)) return reply(req, { error: "This organization can't take new people right now." }, 403);
  return null;
}

const noted = async (who: Caller, action: string) => {
  if (who.role === "developer") await record(who.admin, who.id, action, who.orgId);
};

export const getInvite = (req: Request, who: Caller) => answer(req, who);

export async function newInvite(req: Request, who: Caller, expires: unknown) {
  const end = endOf(expires);
  if (!end) return reply(req, { error: "Choose a day that has not passed." }, 400);
  const no = await refusal(req, who);
  if (no) return no;
  const { error } = await who.admin.from("invite_codes").upsert(
    { org_id: who.orgId, code: makeCode(), expires_at: end.at, created_by: who.id, created_at: new Date().toISOString() },
    { onConflict: "org_id" },
  );
  if (error) { console.error("invite_new failed", error.message); return reply(req, { error: "Could not make a code. Try again." }, 500); }
  await noted(who, "made an invite code");
  return answer(req, who);
}

export async function setInviteExpiry(req: Request, who: Caller, expires: unknown) {
  const end = endOf(expires);
  if (!end) return reply(req, { error: "Choose a day that has not passed." }, 400);
  const no = await refusal(req, who);
  if (no) return no;
  const { error } = await who.admin.from("invite_codes").update({ expires_at: end.at }).eq("org_id", who.orgId);
  if (error) { console.error("invite_expiry failed", error.message); return reply(req, { error: "Could not change the code." }, 500); }
  await noted(who, "changed an invite code");
  return answer(req, who);
}

export async function turnOffInvite(req: Request, who: Caller) {
  const { error } = await who.admin.from("invite_codes").delete().eq("org_id", who.orgId);
  if (error) { console.error("invite_off failed", error.message); return reply(req, { error: "Could not turn the code off." }, 500); }
  await noted(who, "turned off an invite code");
  return answer(req, who);
}

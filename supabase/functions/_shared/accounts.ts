// What the functions that make accounts share: free seats, free usernames, and putting a new account where
// it belongs.
//
// Supabase Auth saves an account's app metadata only AFTER the account row is inserted, so the database
// rule that builds the profile (handle_new_user) cannot see the organization or role yet: it makes a plain
// receiver with no organization. So after creating an account, the functions place it here, with the
// service role (which the profile guards allow). If that fails, the half-made account is removed again.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

// How many more people the organization's plan allows right now. null = no limit. Developer accounts take
// no seat. The database trigger has the final say; this is for saying so before anything is made.
export async function seatsLeft(db: SupabaseClient, orgId: string): Promise<number | null> {
  const { data: org } = await db.from("organizations").select("seat_limit_override, plans(seat_limit)").eq("id", orgId).single();
  // deno-lint-ignore no-explicit-any
  const limit = org?.seat_limit_override ?? (org as any)?.plans?.seat_limit ?? null;
  if (limit === null) return null;
  const { count } = await db.from("profiles").select("id", { count: "exact", head: true }).eq("org_id", orgId).neq("role", "developer");
  return Math.max(0, limit - (count ?? 0));
}

// A suspended organization, or one whose plan has ended, takes no one new by invite code.
export function closed(org: { status: string; suspended_at?: string | null; grace_ends_at?: string | null }): boolean {
  return !!org.suspended_at || org.status === "canceled"
    || (org.status === "past_due" && !(org.grace_ends_at && new Date(org.grace_ends_at) > new Date()));
}

// Is this username used by an account, or held by a sign-up that is not paid yet? (The unique index on the
// account has the final say.)
export async function usernameTaken(db: SupabaseClient, username: string): Promise<boolean> {
  const since = new Date(Date.now() - 48 * 3600_000).toISOString();
  const [taken, reserved] = await Promise.all([
    db.from("profiles").select("id", { head: true, count: "exact" }).eq("username", username),
    db.from("pending_signups").select("id", { head: true, count: "exact" }).eq("username", username).gt("created_at", since),
  ]);
  return (taken.count ?? 0) + (reserved.count ?? 0) > 0;
}

export async function placeAccount(
  admin: SupabaseClient,
  userId: string,
  place: { org_id: string; role: string; username: string },
): Promise<string | null> {
  const { error } = await admin.from("profiles").update(place).eq("id", userId);
  if (!error) return null;
  await admin.auth.admin.deleteUser(userId); // nothing half-made stays behind
  return error.message;
}

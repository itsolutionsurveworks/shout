// Putting a new account where it belongs.
//
// Supabase Auth saves an account's app metadata only AFTER the account row is inserted, so the database
// rule that builds the profile (handle_new_user) cannot see the organization or role yet: it makes a plain
// receiver with no organization. So after creating an account, the functions place it here, with the
// service role (which the profile guards allow). If that fails, the half-made account is removed again.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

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

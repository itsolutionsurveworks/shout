// The record of what a developer did (dev_actions, supabase/dev_powers.sql).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

// Returns false when it could not be written, for callers that must not go ahead unrecorded.
export async function record(db: SupabaseClient, actorId: string, action: string, orgId: string | null, target?: string): Promise<boolean> {
  const { data: org } = orgId ? await db.from("organizations").select("name").eq("id", orgId).maybeSingle() : { data: null };
  const { error } = await db.from("dev_actions")
    .insert({ actor_id: actorId, action, org_id: orgId, org_name: org?.name ?? null, target: target ?? null });
  if (error) console.error("Could not record a developer action", action, error.message);
  return !error;
}

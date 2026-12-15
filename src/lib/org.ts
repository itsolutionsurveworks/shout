import { computed } from "vue";
import { cached, isFresh, markFetched } from "./cache";
import { allowance } from "./limits";
import { listen, supabase, type Organization, type Plan } from "./supabase";

// The signed-in person's organization with its plan, shared by the plan bar and the Members tool.
// Cached, so the last known plan shows at once; the loader replaces it. Nothing is limited while it is unknown.
export type OrgWithPlan = Organization & { plans: Plan | null };

export const org = cached<OrgWithPlan | null>("org", null);
export const room = computed(() => allowance(org.value?.plans ?? null, org.value));

export async function loadOrg(orgId: string | null | undefined) {
  if (!orgId) { org.value = null; return; }
  const { data, error } = await supabase.from("organizations").select("*, plans(*)").eq("id", orgId).single();
  if (error) return; // keep what is cached
  org.value = data as OrgWithPlan;
  markFetched("org");
}

// Keeps the organization live for everyone signed in: a payment, a plan change or a cancellation shows up
// without a restart. Safe to call again for the same organization.
let liveId = "";
let liveChannel: ReturnType<typeof supabase.channel> | null = null;
export function startOrgLive(orgId: string | null | undefined) {
  if (!orgId) { stopOrgLive(true); return; }
  if (orgId === liveId) return;
  stopOrgLive(false);
  liveId = orgId;
  liveChannel = supabase.channel(`org-${orgId}`)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "organizations", filter: `id=eq.${orgId}` }, (p) => {
      const row = p.new as Partial<Organization>;
      // The same plan: merge the pushed row. A new plan needs its details, so that one is fetched.
      if (org.value && row.plan_key === org.value.plan_key) org.value = { ...org.value, ...row } as OrgWithPlan;
      else void loadOrg(orgId);
    });
  // On (re)connect, catch up on anything missed while offline.
  listen(liveChannel, (s) => { if (s === "SUBSCRIBED" && !isFresh("org", 5_000)) void loadOrg(orgId); });
  if (!org.value || org.value.id !== orgId) void loadOrg(orgId);
}
export function stopOrgLive(forget = false) {
  if (liveChannel) void supabase.removeChannel(liveChannel);
  liveChannel = null;
  liveId = "";
  if (forget) org.value = null;
}

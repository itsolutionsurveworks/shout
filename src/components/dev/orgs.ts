// The Dev tools cover every organization: which one is picked, and lists split by organization.
import { computed } from "vue";
import { allOrgs } from "../../lib/outside";
import type { Profile } from "../../lib/supabase";
import { devPrefs } from "./prefs";

export const NO_ORG = "No organization";

// The organization picked for the whole panel; null is all of them (also when the picked one is gone).
export const scope = computed(() => allOrgs.value.find((o) => o.id === devPrefs.org) ?? null);
export const inScope = (p: Profile) => !scope.value || p.org_id === scope.value.id;
export const orgName = (id: string | null | undefined) => allOrgs.value.find((o) => o.id === id)?.name ?? NO_ORG;

export interface OrgGroup<T> { id: string; name: string; items: T[] }
// One group per organization that has something in it: the developer's own first, then by name, those
// with no organization last. Items keep the order they came in.
export function byOrg<T>(items: T[], orgOf: (item: T) => string | null | undefined, mine: string | null | undefined): OrgGroup<T>[] {
  const groups = new Map<string, OrgGroup<T>>();
  for (const item of items) {
    const id = orgOf(item) ?? "";
    const group = groups.get(id) ?? { id, name: orgName(id), items: [] };
    group.items.push(item);
    groups.set(id, group);
  }
  const rank = (g: OrgGroup<T>) => (g.name === NO_ORG ? 2 : g.id === mine ? 0 : 1);
  return [...groups.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

// Saving something for one organization before supabase/org_targets.sql was run.
export const explain = (error: { code?: string; message: string }) =>
  error.code === "PGRST204" || error.code === "42703" ? "Run supabase/org_targets.sql to set this up." : error.message;

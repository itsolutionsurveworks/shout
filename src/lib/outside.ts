// People outside your own organization that the app still has to show: the developer ("Shout support") for
// everyone, and, for the developer, whoever they have a conversation with.
import { ref } from "vue";
import { cached, MINUTES } from "./cache";
import { removePerson, upsertPerson } from "./directoryMerge";
import { live } from "./live";
import { supabase, type Organization, type Profile } from "./supabase";

export const SUPPORT = "Shout support";

// A developer's name and photo: all that people in other organizations are given (developer_cards() in
// supabase/dev_powers.sql). The first one is "Shout support".
export interface Card { id: string; full_name: string; avatar_url: string | null }
export const supportCards = cached<Card[]>("support", []);
export async function loadSupport(): Promise<Card[]> {
  const { data, error } = await supabase.rpc("developer_cards");
  // Without dev_powers.sql there is no such thing yet, and nothing to show.
  if (!error) supportCards.value = (data ?? []) as Card[];
  return supportCards.value;
}
export const cardPerson = (c: Card): Profile => ({
  id: c.id, full_name: c.full_name, avatar_url: c.avatar_url, org_name: SUPPORT,
  department: "", role: "developer", email: "", is_online: false,
});

// The developer only: people of other organizations, each labelled with theirs.
export const outsiders = cached<Profile[]>("outsiders", []);
export function addOutsiders(list: Profile[]) {
  const byId = new Map(outsiders.value.map((p) => [p.id, p]));
  for (const p of list) byId.set(p.id, p);
  outsiders.value = [...byId.values()];
}
async function orgNames(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const { data } = await supabase.from("organizations").select("id, name").in("id", ids);
  return new Map(((data ?? []) as { id: string; name: string }[]).map((o) => [o.id, o.name]));
}
// The developer's lookup of people they have shouts with. It also answers whose accounts are gone: a developer
// can read every profile, so a missing one was deleted. Their own is asked for too, and without it (a lapsed
// sign-in reads nothing and reports no error) nothing is concluded.
export async function loadOutsiders(me: string, ids: string[]): Promise<Set<string>> {
  const gone = new Set<string>();
  if (!ids.length) return gone;
  const { data, error } = await supabase.from("profiles").select("*").in("id", [me, ...ids]);
  if (error) { console.warn("Could not look up people in other organizations", error.message); return gone; }
  const found = (data ?? []) as Profile[];
  const people = found.filter((p) => p.id !== me);
  if (people.length < found.length) for (const id of ids) if (!people.some((p) => p.id === id)) gone.add(id);
  if (gone.size) outsiders.value = outsiders.value.filter((p) => !gone.has(p.id));
  const names = await orgNames([...new Set(people.map((p) => p.org_id).filter((id): id is string => !!id))]);
  addOutsiders(people.map((p) => ({ ...p, org_name: names.get(p.org_id ?? "") ?? "" })));
  return gone;
}

// Who sent these? Row security hides other organizations' profiles from everyone but the developer, so a
// developer's name comes from their card. Anyone from outside `me`'s organization carries `org_name`.
export async function findPeople(me: Profile, ids: string[]): Promise<Profile[]> {
  const { data, error } = await supabase.from("profiles").select("*").in("id", ids);
  if (error) throw error;
  const found = (data ?? []) as Profile[];
  const missing = ids.filter((id) => !found.some((p) => p.id === id));
  if (missing.length) found.push(...(await loadSupport()).filter((c) => missing.includes(c.id)).map(cardPerson));
  const foreign = found.filter((p) => !p.org_name && p.org_id && me.org_id && p.org_id !== me.org_id);
  const names = await orgNames([...new Set(foreign.filter((p) => p.role !== "developer").map((p) => p.org_id as string))]);
  return found.map((p) => (!foreign.includes(p) ? p
    : { ...p, department: "", org_name: p.role === "developer" ? SUPPORT : names.get(p.org_id as string) ?? "" }));
}

// The developer's Dev tools cover every organization, while the people list is only their own. Held in
// memory only: other organizations' staff lists are not saved on this computer.
export const everyone = ref<Profile[]>([]);
export const allOrgs = ref<Organization[]>([]);
let everyoneAt = 0;
export async function loadEveryone() {
  const [people, orgs] = await Promise.all([
    supabase.from("profiles").select("*").order("full_name"),
    supabase.from("organizations").select("*").order("name"),
  ]);
  if (people.error || orgs.error) throw people.error ?? orgs.error;
  everyone.value = (people.data ?? []) as Profile[];
  allOrgs.value = (orgs.data ?? []) as Organization[];
  everyoneAt = Date.now();
}
// Read only when there is nothing, or it has aged.
export const ensureEveryone = () => (Date.now() - everyoneAt < 10 * MINUTES ? Promise.resolve() : loadEveryone());
// Kept current while the Dev tools exist. Nothing is added to a list that was never read.
export function watchEveryone(): () => void {
  return live("dev-everyone", (ch) => ch
    .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, (p) => {
      if (!everyone.value.length) return;
      if (p.eventType === "DELETE") everyone.value = removePerson(everyone.value, (p.old as { id: string }).id);
      else everyone.value = upsertPerson(everyone.value, p.new as Profile);
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "organizations" }, (p) => {
      if (!allOrgs.value.length) return;
      const row = p.new as Organization;
      if (p.eventType === "DELETE") allOrgs.value = allOrgs.value.filter((o) => o.id !== (p.old as { id: string }).id);
      else if (allOrgs.value.some((o) => o.id === row.id)) patchOrg(row.id, row);
      else allOrgs.value = [...allOrgs.value, row].sort((a, b) => a.name.localeCompare(b.name));
    }),
  (again) => { if (again) void loadEveryone().catch((e) => console.warn("Could not catch up on other organizations", e.message ?? e)); });
}

// What the developer just saved for one organization, shown without reading them all again.
export function patchOrg(id: string, patch: Partial<Organization>) {
  allOrgs.value = allOrgs.value.map((o) => (o.id === id ? { ...o, ...patch } : o));
}

// "Shout" beside a person in Organizations: the app goes to the People tab and opens their chat.
export const chatRequest = ref<Profile | null>(null);

// Signing out: nothing held here may be seen by the next person.
export function forgetOutside() {
  supportCards.value = [];
  outsiders.value = [];
  everyone.value = [];
  allOrgs.value = [];
  everyoneAt = 0;
  chatRequest.value = null;
}

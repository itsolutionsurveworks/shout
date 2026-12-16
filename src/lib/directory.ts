import { ref } from "vue";
import { onActive } from "./active";
import { cached, isFresh, markFetched, MINUTES } from "./cache";
import {
  addMember, applyProfileChange, removeGroup, removeMember, removePerson, removePersonFromGroups, upsertGroup, upsertPerson,
  type DirGroup,
} from "./directoryMerge";
import { live } from "./live";
import { onRefresh } from "./refresh";
import { supabase, type Profile } from "./supabase";

export type { DirGroup } from "./directoryMerge";

// The one shared, live list of an organization's people and groups. Every screen reads these refs.
// It is loaded once, then kept current by merging the changes the server pushes (no re-download), and by the
// results of the app's own actions, which are merged the moment they succeed. A full reload still happens when
// the connection comes back, when the window is used again after a while, and on the Refresh button.
export const people = cached<Profile[]>("directory:people", []);
export const groups = cached<DirGroup[]>("directory:groups", []);
// Placeholders show only until the first load ends, and only when nothing is saved yet.
export const directoryLoading = ref(!people.value.length);
export const directoryFailed = ref(false);

const FRESH = "directory";
let startedKey = "";
let startedUser = "";
let orgId: string | null = null;
let withGroups = true;
let offLive: (() => void) | null = null;
let offActive: (() => void) | null = null;
let offRefresh: (() => void) | null = null;
let inFlight: Promise<void> | null = null;

// Throws when a request fails (the Refresh button reports it); the lists on screen stay as they were.
export function loadDirectory(): Promise<void> {
  inFlight ??= (async () => {
    // Own organization only. A developer's account can read every organization, so it has to say so.
    const profiles = supabase.from("profiles").select("*").order("full_name");
    const own = supabase.from("groups").select("id, name, avatar_url, created_by, group_members(user_id)").order("name");
    const [p, g] = await Promise.all([
      orgId ? profiles.eq("org_id", orgId) : profiles,
      // Plain senders have no groups (the database allows reading them, the app simply does not use them).
      withGroups ? (orgId ? own.eq("org_id", orgId) : own) : Promise.resolve({ data: [], error: null }),
    ]);
    directoryLoading.value = false;
    directoryFailed.value = !!(p.error || g.error);
    if (p.error) throw p.error;
    if (g.error) throw g.error;
    people.value = (p.data ?? []) as Profile[];
    groups.value = (g.data ?? []).map((x: any): DirGroup => ({
      id: x.id, name: x.name, avatar_url: x.avatar_url ?? null, created_by: x.created_by ?? null,
      members: x.group_members.map((m: { user_id: string }) => m.user_id),
    }));
    markFetched(FRESH);
  })().finally(() => { inFlight = null; });
  return inFlight;
}
const quietReload = () => loadDirectory().catch((e) => console.error("Directory load failed", e));

// Start (or switch to) keeping the lists live for this account. Safe to call again for the same account.
export function startDirectory(me: Profile) {
  const key = `${me.id}|${me.org_id ?? ""}|${me.role === "sender"}`;
  if (key === startedKey) return;
  stopDirectory(startedUser !== "" && startedUser !== me.id);
  startedKey = key;
  startedUser = me.id;
  orgId = me.org_id ?? null;
  withGroups = me.role !== "sender";

  // Only this organization's rows are pushed to us (the database checks it too). A DELETE cannot be filtered:
  // it carries only an id, and removing an id we do not hold changes nothing.
  const filter = orgId ? { filter: `org_id=eq.${orgId}` } : {};
  // Every (re)connect catches up on anything missed meanwhile, except right after a load that just ran.
  offLive = live(`directory-${orgId ?? "all"}-${me.id}`, (ch) => {
    ch.on("postgres_changes", { event: "*", schema: "public", table: "profiles", ...filter }, (p) => {
      if (p.eventType === "DELETE") {
        const id = (p.old as { id?: string }).id;
        if (!id) return;
        people.value = removePerson(people.value, id);
        groups.value = removePersonFromGroups(groups.value, id);
      } else {
        // An account is created first and placed in its organization a moment later, so a person usually
        // arrives as an UPDATE: always add-or-update.
        people.value = applyProfileChange(people.value, p.new as Profile, orgId);
      }
    });
    if (withGroups) {
      ch.on("postgres_changes", { event: "*", schema: "public", table: "groups", ...filter }, (p) => {
        if (p.eventType === "DELETE") {
          const id = (p.old as { id?: string }).id;
          if (id) groups.value = removeGroup(groups.value, id);
        } else groups.value = upsertGroup(groups.value, p.new as DirGroup);
      });
      ch.on("postgres_changes", { event: "*", schema: "public", table: "group_members" }, (p) => {
        if (p.eventType === "INSERT") {
          const n = p.new as { group_id: string; user_id: string };
          groups.value = addMember(groups.value, n.group_id, n.user_id);
        } else if (p.eventType === "DELETE") {
          const o = p.old as { group_id?: string; user_id?: string };
          if (o.group_id && o.user_id) groups.value = removeMember(groups.value, o.group_id, o.user_id);
        }
      });
    }
    return ch;
  }, () => { if (!isFresh(FRESH, 5_000)) void quietReload(); });

  offRefresh = onRefresh(loadDirectory);
  // Coming back to the window after a long time: one catch-up load (live changes cover the rest).
  offActive = onActive(() => { if (!isFresh(FRESH, 10 * MINUTES)) void quietReload(); }, 60_000);
  if (!people.value.length || !isFresh(FRESH, 10 * MINUTES)) void quietReload();
}

// Stop listening. `forget` also empties the lists (signing out, or another person signing in).
export function stopDirectory(forget = false) {
  offLive?.(); offLive = null;
  offActive?.(); offActive = null;
  offRefresh?.(); offRefresh = null;
  startedKey = "";
  if (forget) {
    startedUser = "";
    people.value = [];
    groups.value = [];
    directoryLoading.value = true;
  }
}

// ---- Results of the app's own actions, merged at once (the server's push then lands as a harmless repeat) ----
export const mergePerson = (row: Profile) => { people.value = upsertPerson(people.value, row); };
export function patchPerson(id: string, patch: Partial<Profile>) {
  const p = people.value.find((x) => x.id === id);
  if (p) people.value = upsertPerson(people.value, { ...p, ...patch });
}
export function dropPerson(id: string) {
  people.value = removePerson(people.value, id);
  groups.value = removePersonFromGroups(groups.value, id);
}
export const mergeGroup = (row: Partial<DirGroup> & { id: string }) => { groups.value = upsertGroup(groups.value, row); };

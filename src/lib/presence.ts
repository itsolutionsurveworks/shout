import { ref, watch } from "vue";
import { org } from "./org";
import { supabase, type Profile } from "./supabase";

type RealtimeChannel = ReturnType<typeof supabase.channel>;

// Live "who is online" set, driven by Supabase Realtime Presence.
// Every signed-in client joins its organization's channel and tracks itself. The server
// pushes joins/leaves to everyone instantly, and drops a user as soon as their
// socket closes (app quit, network lost, sign-out). No DB writes are needed.
export const onlineIds = ref<Set<string>>(new Set());

// 0.1.20 and older announce themselves on one shared channel. Only the first organization (code "default")
// ever ran those builds, so its newer apps join that channel as well, or the two would look offline to each
// other. Remove once everyone there is on 0.1.21 or later.
const SHARED = "office-presence";

let channels: RealtimeChannel[] = [];
let trackedKey: string | null = null;
let unwatch: (() => void) | null = null;

function join(name: string, me: Profile) {
  const ch = supabase.channel(name, { config: { presence: { key: me.id } } });
  channels.push(ch);

  ch.on("presence", { event: "sync" }, () => {
    onlineIds.value = new Set(channels.flatMap((c) => Object.keys(c.presenceState())));
  }).subscribe(async (status) => {
    // Fires again after every reconnect, so we re-announce ourselves each time.
    if (status === "SUBSCRIBED") {
      await ch.track({ name: me.full_name, role: me.role, online_at: new Date().toISOString() });
    }
  });
}

export function startPresence(me: Profile) {
  // Token refreshes re-fire auth events; don't tear down a live channel for the same user.
  const key = `${me.id}|${me.org_id ?? ""}`;
  if (channels.length && trackedKey === key) return;
  stopPresence();

  trackedKey = key;
  // One channel per organization, so people only see and count their own organization.
  // An account with no organization yet has only the shared one.
  join(me.org_id ? `${SHARED}:${me.org_id}` : SHARED, me);
  if (!me.org_id) return;
  // The organization's code arrives with the organization, at once from the cache or a moment later.
  unwatch = watch(() => org.value?.id === me.org_id && org.value?.slug === "default", (first) => {
    if (first && !channels.some((c) => c.topic === `realtime:${SHARED}`)) join(SHARED, me);
  }, { immediate: true });
}

// The developer's Dev tools show who is online in every organization. These only listen: nothing is tracked,
// so the developer does not appear in anyone else's list.
export const elsewhereIds = ref<Set<string>>(new Set());
let watching: RealtimeChannel[] = [];
let wanted = "";
let leaving: Promise<unknown> = Promise.resolve();

// `orgs`: every organization. My own is already joined above, and so is the old shared channel when my
// organization is the first one. An empty list stops listening.
export function watchPresence(orgs: { id: string; slug: string }[], myOrgId: string | null | undefined) {
  const names = orgs.filter((o) => o.id !== myOrgId).map((o) => `${SHARED}:${o.id}`);
  if (myOrgId && orgs.some((o) => o.slug === "default" && o.id !== myOrgId)) names.push(SHARED);
  const key = names.join();
  if (key === wanted) return;
  wanted = key;
  const old = watching;
  watching = [];
  elsewhereIds.value = new Set();
  // A channel being left cannot be joined again until it has gone.
  leaving = leaving.then(() => Promise.all(old.map((ch) => supabase.removeChannel(ch)))).then(() => {
    if (wanted !== key) return;
    watching = names.map((name) => {
      const ch = supabase.channel(name);
      ch.on("presence", { event: "sync" }, () => {
        elsewhereIds.value = new Set(watching.flatMap((c) => Object.keys(c.presenceState())));
      }).subscribe();
      return ch;
    });
  });
}

export function stopPresence() {
  unwatch?.();
  unwatch = null;
  // removeChannel untracks and leaves the channel; others see us go offline right away.
  for (const ch of channels) supabase.removeChannel(ch);
  channels = [];
  trackedKey = null;
  onlineIds.value = new Set();
  watchPresence([], null);
}

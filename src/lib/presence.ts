import { ref } from "vue";
import { supabase, type Profile } from "./supabase";

type RealtimeChannel = ReturnType<typeof supabase.channel>;

// Live "who is online" set, driven by Supabase Realtime Presence.
// Every signed-in client joins its organization's channel and tracks itself. The server
// pushes joins/leaves to everyone instantly, and drops a user as soon as their
// socket closes (app quit, network lost, sign-out). No DB writes are needed.
export const onlineIds = ref<Set<string>>(new Set());

let channel: RealtimeChannel | null = null;
let trackedKey: string | null = null;

export function startPresence(me: Profile) {
  // Token refreshes re-fire auth events; don't tear down a live channel for the same user.
  const key = `${me.id}|${me.org_id ?? ""}`;
  if (channel && trackedKey === key) return;
  stopPresence();

  trackedKey = key;
  // One channel per organization, so people only see and count their own organization.
  // An account with no organization yet keeps the old shared name.
  const ch = supabase.channel(me.org_id ? `office-presence:${me.org_id}` : "office-presence", {
    config: { presence: { key: me.id } },
  });
  channel = ch;

  ch.on("presence", { event: "sync" }, () => {
    onlineIds.value = new Set(Object.keys(ch.presenceState()));
  }).subscribe(async (status) => {
    // Fires again after every reconnect, so we re-announce ourselves each time.
    if (status === "SUBSCRIBED") {
      await ch.track({ name: me.full_name, role: me.role, online_at: new Date().toISOString() });
    }
  });
}

export function stopPresence() {
  if (channel) {
    // removeChannel untracks and leaves the channel; others see us go offline right away.
    supabase.removeChannel(channel);
    channel = null;
  }
  trackedKey = null;
  onlineIds.value = new Set();
}

import { computed, ref, type Ref } from "vue";
import { supabase, type Notification } from "./supabase";
import { live } from "./live";
import { cached } from "./cache";
import { aggregateReceipt, type Receipt } from "./receipts";
import { onActive } from "./active";

// One chat message = one send action. A group shout is several rows sharing a batch_id.
export interface ChatMessage {
  key: string;
  message: string;
  created_at: string;
  group_id: string | null;
  sender_id: string;
  mine: boolean;
  rows: Notification[];
  receipt: Receipt | undefined;
}

export type ChatTarget = { kind: "user" | "group"; id: string };

// History paging (rows, not messages). See the egress notes in useThread().
export const PAGE = 30;            // rows per "Load earlier messages" press, and messages shown per step
const FIRST_LOAD = 100;            // rows fetched on a cold start (cache empty)
const KEEP_ROWS = 500;             // local cache cap
const SYNC_MARGIN_MS = 60_000;

// History of everything I've sent and received, kept live through Realtime.
// Rows are stored by id so an insert echo / update never duplicates a message.
// showsGroups: false for accounts with no group list, so group shouts they receive are listed
// under the person who sent them instead of being hidden.
export function useThread(meId: Ref<string> | string, showsGroups: () => boolean = () => true) {
  const id = () => (typeof meId === "string" ? meId : meId.value);
  // Cached per sender, so the history shows instantly on the next launch.
  const rows = cached<Record<string, Notification>>(`sent:${id()}`, {});

  // Egress design: the first load fetches only the newest FIRST_LOAD rows. After that, load() asks for
  // rows that CHANGED since the last sync (new, delivered or acknowledged), usually a handful. Older
  // history is fetched in PAGE-row steps, only when the user presses "Load earlier messages".
  const lastSeen = cached<string | null>(`sent-seen:${id()}`, null); // newest timestamp already synced
  const allLoaded = cached<boolean>(`sent-all:${id()}`, false);      // true when the first load held all history
  const exhausted = ref<Record<string, boolean>>({});                // conversations with nothing older left
  const loadingEarlier = ref(false);
  // False only while the very first history is on its way and nothing is saved yet.
  const loaded = ref(Object.keys(rows.value).length > 0 || !!lastSeen.value);

  function merge(n: Notification) {
    rows.value[n.id] = { ...rows.value[n.id], ...n };
  }

  // Deleted accounts: the server removed their shouts with them, and a catch-up only ever brings what is new
  // or changed, so the saved copies have to be dropped here.
  function forget(gone: Set<string>) {
    for (const [key, n] of Object.entries(rows.value)) if (gone.has(n.sender_id) || gone.has(n.recipient_id)) delete rows.value[key];
  }

  // Changes pushed or synced for shouts older than what is loaded are skipped: adding one would leave a
  // gap, and "Load earlier messages" (which continues from the oldest row) would jump over it.
  function mergeChanges(list: Notification[]) {
    const oldest = Math.min(...Object.values(rows.value).map((n) => Date.parse(n.created_at)));
    for (const n of list) {
      if (allLoaded.value || rows.value[n.id] || !(Date.parse(n.created_at) < oldest)) merge(n);
    }
  }

  const stamp = (n: Notification) =>
    Math.max(Date.parse(n.created_at), Date.parse(n.delivered_at ?? "") || 0, Date.parse(n.acknowledged_at ?? "") || 0);
  const mineFilter = () => `sender_id.eq.${id()},recipient_id.eq.${id()}`;

  // Grows when older history is asked for, so freshly loaded rows are not trimmed straight away.
  let keep = KEEP_ROWS;
  function trim() {
    const ids = Object.keys(rows.value);
    if (ids.length <= keep) return;
    ids.sort((a, b) => Date.parse(rows.value[b].created_at) - Date.parse(rows.value[a].created_at));
    for (const old of ids.slice(keep)) delete rows.value[old];
    allLoaded.value = false; // something older than the cache may exist again
  }

  async function load() {
    const seen = lastSeen.value;
    const delta = !!seen && Object.keys(rows.value).length > 0;
    let q = supabase.from("notifications").select("*");
    if (delta) {
      // Margin for clock skew and commit order. Re-fetching a row we already have is harmless.
      const since = new Date(Date.parse(seen!) - SYNC_MARGIN_MS).toISOString();
      q = q.or(`and(or(${mineFilter()}),or(created_at.gt.${since},delivered_at.gt.${since},acknowledged_at.gt.${since}))`)
        .order("created_at", { ascending: false }).limit(KEEP_ROWS);
    } else {
      q = q.or(mineFilter()).order("created_at", { ascending: false }).limit(FIRST_LOAD);
    }
    const { data, error } = await q;
    loaded.value = true;
    // On failure keep the rows we already show (the cached copy) instead of blanking them.
    if (error) throw error;
    const list = (data ?? []) as Notification[];
    if (delta) {
      mergeChanges(list);
    } else {
      const map: Record<string, Notification> = {};
      for (const n of list) map[n.id] = n;
      rows.value = map;
      allLoaded.value = list.length < FIRST_LOAD;
      exhausted.value = {};
    }
    const newest = Math.max(0, ...Object.values(rows.value).map(stamp));
    if (newest) lastSeen.value = new Date(newest).toISOString();
    trim();
  }

  const inConversation = (n: Notification, t: ChatTarget) => {
    if (t.kind === "group") return n.group_id === t.id;
    const mine = id();
    if (n.group_id && (showsGroups() || n.sender_id === mine)) return false;
    return (n.sender_id === mine && n.recipient_id === t.id) || (n.sender_id === t.id && n.recipient_id === mine);
  };

  // Older history for ONE conversation, PAGE rows per press. Returns how many rows came back.
  async function loadEarlier(t: ChatTarget): Promise<number> {
    const key = `${t.kind}:${t.id}`;
    if (loadingEarlier.value) return 0;
    loadingEarlier.value = true;
    try {
      const mine = id();
      const local = Object.values(rows.value).filter((n) => inConversation(n, t));
      const oldest = local.length ? Math.min(...local.map((n) => Date.parse(n.created_at))) : Date.now();
      let q = supabase.from("notifications").select("*").lt("created_at", new Date(oldest).toISOString())
        .order("created_at", { ascending: false }).limit(PAGE);
      if (t.kind === "group") q = q.eq("group_id", t.id);
      else {
        if (showsGroups()) q = q.is("group_id", null);
        q = q.or(`and(sender_id.eq.${mine},recipient_id.eq.${t.id}),and(sender_id.eq.${t.id},recipient_id.eq.${mine})`);
      }
      const { data, error } = await q;
      if (error) throw error;
      const list = (data ?? []) as Notification[];
      for (const n of list) merge(n);
      // A group shout is one row per recipient: finish the oldest batch so its receipts are complete.
      const tail = list[list.length - 1];
      if (tail?.batch_id) {
        const rest = await supabase.from("notifications").select("*").eq("batch_id", tail.batch_id);
        if (!rest.error) for (const n of (rest.data ?? []) as Notification[]) merge(n);
      }
      if (list.length < PAGE) exhausted.value[key] = true;
      keep = Math.max(keep, Object.keys(rows.value).length);
      return list.length;
    } finally {
      loadingEarlier.value = false;
    }
  }
  // False once everything is known to be loaded, so the button disappears.
  const canLoadEarlier = (t: ChatTarget | null) => !!t && !allLoaded.value && !exhausted.value[`${t.kind}:${t.id}`];

  // Oldest-first list of messages.
  const messages = computed<ChatMessage[]>(() => {
    const byKey = new Map<string, Notification[]>();
    for (const n of Object.values(rows.value)) {
      const k = n.batch_id ?? n.id;
      (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(n);
    }
    return [...byKey.entries()]
      .map(([key, rs]) => ({
        key,
        message: rs[0].message,
        created_at: rs[0].created_at,
        group_id: rs[0].group_id,
        sender_id: rs[0].sender_id,
        mine: rs[0].sender_id === id(),
        rows: rs,
        receipt: aggregateReceipt(rs.map((r) => r.status)),
      }))
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  });

  function forTarget(t: ChatTarget | null): ChatMessage[] {
    if (!t) return [];
    return messages.value.filter((m) => m.rows.some((n) => inConversation(n, t)));
  }

  const subscribe = (ch: ReturnType<typeof supabase.channel>) => ch
    .on("postgres_changes",
      { event: "*", schema: "public", table: "notifications", filter: `sender_id=eq.${id()}` },
      (p) => { if (p.new && "id" in p.new) mergeChanges([p.new as Notification]); })
    .on("postgres_changes",
      { event: "*", schema: "public", table: "notifications", filter: `recipient_id=eq.${id()}` },
      (p) => { if (p.new && "id" in p.new) mergeChanges([p.new as Notification]); })
    // A DELETE cannot be filtered and carries only the id: one we hold nothing of changes nothing.
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "profiles" },
      (p) => { const gone = (p.old as { id?: string }).id; if (gone) forget(new Set([gone])); });

  // A background refresh that fails keeps the cached rows on screen; the reason goes to the console.
  const quietLoad = () => { load().catch((e) => console.warn("History refresh failed", e?.message ?? e)); };
  let offActive: (() => void) | undefined;
  let offLive: (() => void) | undefined;

  return {
    rows, messages, forTarget, merge, forget, load, loadEarlier, canLoadEarlier, loadingEarlier, loaded,
    // Realtime is the fast path; a light refetch (and on window focus) guarantees replies
    // still show up if an event is dropped.
    start() {
      offLive = live(`thread-${id()}`, subscribe, quietLoad);
      setTimeout(() => (loaded.value = true), 8000); // no connection: stop showing placeholders
      // Egress: no polling timer. Realtime pushes changes; this refetches when the app becomes active.
      offActive = onActive(quietLoad);
    },
    stop() {
      offActive?.();
      offLive?.();
    },
  };
}

export interface ChatGroup { id: string; name: string; members: string[]; avatar_url?: string | null; can_edit_photo?: boolean }

// "14:05" today, "Yesterday", weekday this week, otherwise a short date.
/** "Dec 4" for this year, "Dec 4, 2025" for earlier ones. */
export function shortDate(d: Date): string {
  const year = d.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return d.toLocaleDateString([], { day: "numeric", month: "short", year });
}

export function chatTime(iso: string): string {
  const d = new Date(iso), now = new Date();
  const days = Math.floor((new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 864e5);
  if (days <= 0) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (days === 1) return "Yesterday";
  if (days < 7) return d.toLocaleDateString([], { weekday: "long" });
  return shortDate(d);
}

export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const days = Math.floor((new Date(new Date().toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 864e5);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

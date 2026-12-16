<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from "vue";
import { CheckCheck, Clock } from "lucide-vue-next";
import EmptyState from "../components/ui/EmptyState.vue";
import MegaphoneIcon from "../components/ui/MegaphoneIcon.vue";
import LoadingRows from "../components/ui/LoadingRows.vue";
import { supabase, type Notification, type Profile } from "../lib/supabase";
import { live } from "../lib/live";
import { vKeepScroll } from "../lib/keepScroll";
import { onRefresh } from "../lib/refresh";
import { onActive } from "../lib/active";
import { cached, isFresh, markFetched, MINUTES } from "../lib/cache";
import { dayLabel } from "../lib/thread";
import MessageContent from "../components/MessageContent.vue";
import { captionOf, gifUrl } from "../lib/media";
import UserAvatar from "../components/UserAvatar.vue";
import { findPeople } from "../lib/outside";

// Receiver's home: the same chat look as the sender, but showing only incoming shouts.
// Shouts still pop up in their own alert window; this is the history behind it.
const props = defineProps<{ me: Profile }>();

// Cached per receiver: the last shout history and sender names show before the network answers.
const shouts = cached<Notification[]>(`shouts:${props.me.id}`, []);
const senders = cached<Record<string, Profile>>(`senders:${props.me.id}`, {});
const scroller = ref<HTMLElement | null>(null);

// Egress design (same as the sender thread): the first load takes the newest FIRST_LOAD rows, later loads
// only rows that changed since the last sync, and older history comes PAGE rows at a time on request.
const PAGE = 30, FIRST_LOAD = 100, KEEP_ROWS = 500, SYNC_MARGIN_MS = 60_000;
const lastSeen = cached<string | null>(`shouts-seen:${props.me.id}`, null);
const allLoaded = cached<boolean>(`shouts-all:${props.me.id}`, false);
const exhausted = ref(false);
const loadingEarlier = ref(false);
// False only while the very first history is on its way and nothing is saved yet.
const loaded = ref(shouts.value.length > 0 || !!lastSeen.value);
const visible = ref(PAGE);
const stamp = (n: Notification) =>
  Math.max(Date.parse(n.created_at), Date.parse(n.delivered_at ?? "") || 0, Date.parse(n.acknowledged_at ?? "") || 0);

// Grows when older history is asked for, so freshly loaded rows are not trimmed straight away.
let keep = KEEP_ROWS;
function mergeShouts(list: Notification[]) {
  const byId = new Map(shouts.value.map((n) => [n.id, n]));
  for (const n of list) byId.set(n.id, { ...byId.get(n.id), ...n });
  const all = [...byId.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  if (all.length > keep) allLoaded.value = false;
  shouts.value = all.slice(0, keep);
  const newest = Math.max(0, ...shouts.value.map(stamp));
  if (newest) lastSeen.value = new Date(newest).toISOString();
}

// Changes to shouts older than what is loaded are skipped, so "Load earlier messages" leaves no gap.
function mergeChanges(list: Notification[]) {
  const oldest = shouts.value.length ? Date.parse(shouts.value[shouts.value.length - 1].created_at) : 0;
  const known = new Set(shouts.value.map((n) => n.id));
  mergeShouts(list.filter((n) => allLoaded.value || known.has(n.id) || !(Date.parse(n.created_at) < oldest)));
}

// Names are cached. Unknown senders are looked up at once; known ones are re-read a few times a day
// (and on Refresh) so a renamed account does not keep its old name here.
async function loadSenders(list: Notification[], refetch = false) {
  const ids = [...new Set(list.map((n) => n.sender_id))].filter((id) => refetch || !senders.value[id]);
  if (!ids.length) return;
  for (const p of await findPeople(props.me, ids)) senders.value[p.id] = p;
  if (refetch) markFetched(`senders:${props.me.id}`);
}

async function load(refreshNames = false) {
  const delta = !!lastSeen.value && shouts.value.length > 0;
  let q = supabase.from("notifications").select("*").eq("recipient_id", props.me.id);
  if (delta) {
    const since = new Date(Date.parse(lastSeen.value!) - SYNC_MARGIN_MS).toISOString();
    q = q.or(`created_at.gt.${since},delivered_at.gt.${since},acknowledged_at.gt.${since}`).order("created_at", { ascending: false }).limit(KEEP_ROWS);
  } else {
    q = q.order("created_at", { ascending: false }).limit(FIRST_LOAD);
  }
  const { data, error } = await q;
  loaded.value = true;
  // On failure keep the cached history on screen and report the error.
  if (error) throw error;
  const list = (data ?? []) as Notification[];
  if (delta) mergeChanges(list);
  else {
    shouts.value = [];
    mergeShouts(list);
    allLoaded.value = list.length < FIRST_LOAD;
    exhausted.value = false;
  }
  const stale = refreshNames || !isFresh(`senders:${props.me.id}`, 360 * MINUTES);
  await loadSenders(stale ? shouts.value : list, stale);
}

const earlierError = ref("");
async function loadEarlier() {
  if (loadingEarlier.value) return;
  visible.value += PAGE;
  if (shouts.value.length >= visible.value || allLoaded.value || exhausted.value) return; // enough is already local
  loadingEarlier.value = true;
  earlierError.value = "";
  try {
    const oldest = shouts.value.length ? Math.min(...shouts.value.map((n) => Date.parse(n.created_at))) : Date.now();
    const { data, error } = await supabase.from("notifications").select("*").eq("recipient_id", props.me.id)
      .lt("created_at", new Date(oldest).toISOString()).order("created_at", { ascending: false }).limit(PAGE);
    if (error) throw error;
    const list = (data ?? []) as Notification[];
    keep = Math.max(keep, shouts.value.length + list.length);
    mergeShouts(list);
    if (list.length < PAGE) exhausted.value = true;
    await loadSenders(list);
  } catch (e) {
    console.error("Load earlier failed", e);
    earlierError.value = "Could not load earlier messages. Try again.";
  } finally {
    loadingEarlier.value = false;
  }
}
const canEarlier = computed(() => shouts.value.length > visible.value || (!allLoaded.value && !exhausted.value));

const loadQuietly = () => { load().catch((e) => console.error("Load failed", e)); };

// Oldest first, with a day separator whenever the day changes (like the sender's thread).
const items = computed(() => {
  let last = "";
  return shouts.value.slice(0, visible.value).reverse().map((n) => {
    const day = new Date(n.created_at).toDateString();
    const sep = day !== last ? dayLabel(n.created_at) : null;
    last = day;
    return { n, sep };
  });
});

// Shouts that follow each other from one person, on one day, sit under one name and photo.
const groups = computed(() => {
  const out: { id: string; sep: string | null; senderId: string; list: Notification[] }[] = [];
  for (const { n, sep } of items.value) {
    const last = out[out.length - 1];
    if (last && !sep && last.senderId === n.sender_id) last.list.push(n);
    else out.push({ id: n.id, sep, senderId: n.sender_id, list: [n] });
  }
  return out;
});

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const nameOf = (id: string) => senders.value[id]?.full_name ?? "Someone";
const labelOf = (id: string) => senders.value[id]?.org_name; // someone outside my organization

// Stays true while the newest shout is in view, so a photo finishing its load keeps it there.
let atBottom = true;
function toBottom() {
  atBottom = true;
  nextTick(() => { if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight; });
}
function onScroll() {
  const el = scroller.value;
  if (el) atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
}
function onMediaLoad() {
  if (atBottom) toBottom();
}
// "Load earlier messages" adds rows above: keep the reading position instead of jumping to the bottom.
let earlierH = 0, earlierTop = 0;
function pressEarlier() {
  const el = scroller.value;
  if (el) { earlierH = el.scrollHeight; earlierTop = el.scrollTop; }
  void loadEarlier();
}
watch(() => [items.value.length, items.value[0]?.n.id, items.value[items.value.length - 1]?.n.id] as const,
  ([len, first, last], [oldLen, oldFirst, oldLast]) => {
    if (len > oldLen && first !== oldFirst && last === oldLast) {
      nextTick(() => { if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight - earlierH + earlierTop; });
    } else if (last !== oldLast) toBottom(); // the newest changed, even if the capped length did not
  });

// Realtime is the fast path; the sync on becoming active covers events missed while hidden.
const subscribe = (ch: ReturnType<typeof supabase.channel>) => ch
  .on("postgres_changes",
    { event: "*", schema: "public", table: "notifications", filter: `recipient_id=eq.${props.me.id}` },
    (p) => {
      // Egress: merge the pushed row instead of refetching the whole history on every event.
      const n = p.new as Notification | undefined;
      if (!n || !("id" in n)) return;
      mergeChanges([n]);
      loadSenders([n]).catch((e) => console.error("Sender lookup failed", e)); // only if this sender is unknown
    });

// Refresh button: reload the shout history (KeepAlive: only while shown).
let offRefresh: (() => void) | null = null;
onActivated(() => { offRefresh = onRefresh(() => load(true)); });
onDeactivated(() => offRefresh?.());

let offActive: (() => void) | undefined;
let offLive: (() => void) | undefined;
onMounted(() => {
  toBottom(); // the cached history opens at the newest shout
  offLive = live(`receiver-inbox-${props.me.id}`, subscribe, loadQuietly);
  offActive = onActive(loadQuietly); // egress: no polling timer
  setTimeout(() => (loaded.value = true), 8000); // no connection: stop showing placeholders
});
onUnmounted(() => {
  offRefresh?.();
  offActive?.();
  offLive?.();
});
</script>

<template>
  <div class="relative flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
    <!-- Chat wallpaper -->
    <div ref="scroller" v-keep-scroll.end data-thread class="min-h-0 flex-1 overflow-auto wallpaper px-[clamp(1.75rem,5%,4rem)] pb-6 pt-3"
      @scroll="onScroll" @load.capture="onMediaLoad">
      <!-- A centred column, so the history stays readable in the full-size window. -->
      <div data-column class="mx-auto flex min-h-full w-full max-w-[640px] flex-col space-y-1.5">
      <p v-if="earlierError" class="text-center text-xs text-red-600 dark:text-red-400" role="alert">{{ earlierError }}</p>
      <div v-if="canEarlier && items.length" class="flex justify-center pb-1">
        <button type="button" :disabled="loadingEarlier" @click="pressEarlier"
          class="rounded-full bg-surface px-3 py-1 text-xs font-medium text-slate-600 shadow-sm hover:bg-slate-100 disabled:opacity-50">
          {{ loadingEarlier ? "Loading…" : "Load earlier messages" }}
        </button>
      </div>
      <LoadingRows v-if="!loaded && !items.length" />
      <div v-else-if="!items.length" class="flex flex-1 items-center justify-center">
        <EmptyState :icon="MegaphoneIcon" title="No shouts yet" hint="You'll see them here when someone reaches you." />
      </div>
      <template v-for="g in groups" :key="g.id">
        <div v-if="g.sep" class="flex justify-center py-1">
          <span class="rounded-lg bg-surface/90 px-3 py-1 text-2xs font-medium uppercase text-ink-muted shadow-sm">{{ g.sep }}</span>
        </div>
        <div class="flex items-start gap-2 pt-1">
          <UserAvatar :user="senders[g.senderId] ?? { id: g.senderId }" size-class="h-8 w-8" />
          <div class="flex min-w-0 flex-1 flex-col items-start gap-0.5">
            <p class="mb-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">{{ nameOf(g.senderId) }}<span v-if="labelOf(g.senderId)" class="font-normal text-ink-muted"> · {{ labelOf(g.senderId) }}</span></p>
            <!-- Unanswered shouts stand out; answered ones only carry a small tick. -->
            <div v-for="(n, i) in g.list" :key="n.id" class="relative max-w-[min(100%,28rem)] rounded-2xl px-2.5 pb-1.5 shadow-sm"
              :class="[gifUrl(n.message) ? 'pt-2.5' : 'pt-1.5', i ? 'rounded-tl-md' : 'rounded-tl-none', i < g.list.length - 1 ? 'rounded-bl-md' : '', n.status === 'acknowledged' ? 'bg-bubble' : 'border-l-4 border-emerald-500 bg-emerald-50']">
              <!-- The tail takes the color of the edge it continues. -->
              <span v-if="!i" data-tail aria-hidden="true" class="absolute top-0 h-3 w-[calc(0.5rem+1px)] [clip-path:polygon(0_0,100%_0,100%_100%)]"
                :class="n.status === 'acknowledged' ? '-left-2 bg-bubble' : '-left-[13px] bg-emerald-500'" />
              <MessageContent :text="n.message" text-class="text-sm text-slate-900" />
              <div class="flex items-center justify-end gap-1 text-2xs text-ink-muted" :class="gifUrl(n.message) && !captionOf(n.message) ? 'mt-1.5' : 'mt-0.5'">
                <span v-if="n.status !== 'acknowledged'" class="mr-1 flex items-center gap-1 font-semibold text-emerald-800 dark:text-emerald-400">
                  <Clock class="h-3 w-3" />Waiting for you
                </span>
                <span>{{ time(n.created_at) }}</span>
                <span v-if="n.status === 'acknowledged'" role="img" aria-label="Acknowledged" title="Acknowledged">
                  <CheckCheck class="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                </span>
              </div>
            </div>
          </div>
        </div>
      </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onDeactivated, ref, watch } from "vue";
import { vKeepScroll } from "../../lib/keepScroll";
import { onLogChange } from "../../lib/auditLog";
import { supabase, type Profile } from "../../lib/supabase";
import { chatTime, shortDate, type ChatMessage } from "../../lib/thread";
import { previewText } from "../../lib/media";
import { useEscape } from "../../lib/dismiss";
import UserAvatar from "../UserAvatar.vue";
import GroupAvatar from "../GroupAvatar.vue";
import MessageBubble from "../MessageBubble.vue";
import AuditInfo from "../AuditInfo.vue";
import AppButton from "../ui/AppButton.vue";
import EmptyState from "../ui/EmptyState.vue";
import LoadingRows from "../ui/LoadingRows.vue";
import { ScrollText, SearchX } from "lucide-vue-next";
import { buildConversations, conversationKey, LOG_COLUMNS, took, type Conversation, type Entry, type LogRow } from "./conversations";

// The audit log as conversations: the list on the left, the picked one as chat bubbles.
const props = defineProps<{
  rows: LogRow[];            // the loaded log
  matches: LogRow[] | null;  // search results while searching
  users: Profile[];
  groups: { id: string; name: string; avatar_url?: string | null; members: string[] }[];
  hasOlder: boolean;         // the server has more than is loaded
  canLoadMore: boolean;
  loadingMore: boolean;
  loading?: boolean; // the first fetch is still running
  searching: boolean;
}>();
defineEmits<{ loadMore: [] }>();

// Older messages of single conversations, fetched on request.
const older = ref<Record<string, { rows: LogRow[]; cursor: string; done: boolean }>>({});
const all = computed(() => {
  const byId = new Map<string, LogRow>();
  for (const list of [...Object.values(older.value).map((o) => o.rows), props.matches ?? [], props.rows]) {
    for (const row of list) byId.set(row.id, row);
  }
  return [...byId.values()];
});
const conversations = computed(() => buildConversations(all.value,
  (id) => props.users.find((u) => u.id === id)?.full_name,
  (id) => props.groups.find((g) => g.id === id)?.name));

const matched = computed(() => new Set((props.matches ?? []).map((r) => r.id)));
const isMatch = (e: Entry) => e.rows.some((r) => matched.value.has(r.id));
const shown = computed(() => (props.matches ? conversations.value.filter((c) => c.entries.some(isMatch)) : conversations.value));

const selected = ref<string | null>(null);
// Something is always open; it stays put when new shouts reorder the list.
watch(shown, (list) => {
  if (!list.some((c) => c.key === selected.value)) selected.value = list[0]?.key ?? null;
}, { immediate: true });
const current = computed(() => shown.value.find((c) => c.key === selected.value) ?? null);

const person = (id: string) => props.users.find((u) => u.id === id) ?? { id, full_name: "Someone" };
const groupOf = (c: Conversation) => props.groups.find((g) => g.id === c.ids[0]);
const subtitle = (c: Conversation) => (c.kind === "pair" ? `& ${c.names[1]}` : c.kind === "group" ? "group" : "to several people");
const heading = (c: Conversation) => (c.kind === "pair" ? `${c.names[0]}  ↔  ${c.names[1]}` : c.kind === "group" ? c.names[0] : `${c.names[0]} → several people`);

// ---- The thread -----------------------------------------------------------
function dayLabel(iso: string) {
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return "Today";
  if (d.toDateString() === new Date(Date.now() - 864e5).toDateString()) return "Yesterday";
  return shortDate(d);
}
const RUN_MS = 10 * 60_000;
const items = computed(() => {
  const c = current.value;
  if (!c) return [];
  const list = c.entries.map((e, i) => {
    const before = c.entries[i - 1];
    const sep = !before || dayLabel(before.created_at) !== dayLabel(e.created_at) ? dayLabel(e.created_at) : null;
    const first = !!sep || before.senderId !== e.senderId || Date.parse(e.created_at) - Date.parse(before.created_at) > RUN_MS;
    const msg: ChatMessage = {
      key: e.key, message: e.message, created_at: e.created_at, group_id: e.rows[0].group_id, sender_id: e.senderId,
      mine: c.kind === "pair" && c.ids[0] !== c.ids[1] && e.senderId === c.ids[1], // second person: right side
      rows: [], receipt: e.receipt,
    };
    return { entry: e, sep, first, msg };
  });
  return list.map((item, i) => ({ ...item, last: list[i + 1]?.first ?? true }));
});
function note(e: Entry) {
  if (e.rows.length > 1 || e.rows[0].group_id) return `seen ${e.rows.filter((r) => r.acknowledged_at).length} of ${e.rows.length}`;
  const row = e.rows[0];
  if (row.acknowledged_at) return `seen in ${took(row)}`;
  return e.receipt === "delivered" ? "not seen yet" : "not delivered";
}

// Opens at the newest message, and stays there while new ones arrive.
const scroller = ref<HTMLElement | null>(null);
const toBottom = () => nextTick(() => { if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight; });
watch(selected, toBottom, { immediate: true });
watch(() => current.value?.last.key, () => {
  const el = scroller.value;
  if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 60) void toBottom();
});

// ---- Older messages of one conversation ------------------------------------
const PAGE = 100;
const fetching = ref(false);
const failed = ref("");
const canLoadOlder = computed(() => !!current.value && current.value.kind !== "many" && props.hasOlder && !older.value[current.value.key]?.done);
// Everything from this time on is already loaded for every conversation.
const loadedFrom = computed(() => props.rows.reduce((min, r) => (!min || r.created_at < min ? r.created_at : min), ""));

async function loadOlder() {
  const c = current.value;
  if (!c || fetching.value) return;
  const have = older.value[c.key];
  const cursor = have?.cursor ?? loadedFrom.value;
  let req = supabase.from("notifications").select(LOG_COLUMNS)
    .lte("created_at", cursor || new Date().toISOString())
    .order("created_at", { ascending: false }).limit(PAGE);
  if (c.kind === "group") req = req.eq("group_id", c.ids[0]);
  else {
    const [a, b] = c.ids;
    req = req.is("group_id", null).or(`and(sender_id.eq.${a},recipient_id.eq.${b}),and(sender_id.eq.${b},recipient_id.eq.${a})`);
  }
  fetching.value = true;
  failed.value = "";
  const { data, error } = await req;
  fetching.value = false;
  if (error) return (failed.value = error.message);
  const got = (data ?? []) as unknown as LogRow[];
  const known = new Set(all.value.map((r) => r.id));
  const fresh = got.filter((r) => !known.has(r.id) && conversationKey([r]) === c.key);
  const fromBottom = scroller.value ? scroller.value.scrollHeight - scroller.value.scrollTop : 0;
  older.value = {
    ...older.value,
    [c.key]: {
      rows: [...(have?.rows ?? []), ...fresh],
      cursor: got.length ? got[got.length - 1].created_at : cursor,
      done: got.length < PAGE || !fresh.length,
    },
  };
  // Keep the same messages in view while older ones are added above them.
  await nextTick();
  if (scroller.value && selected.value === c.key) scroller.value.scrollTop = scroller.value.scrollHeight - fromBottom;
}

// A shout seen after its older page was fetched: the pushed row brings the new status.
onBeforeUnmount(onLogChange((row) => {
  for (const o of Object.values(older.value)) {
    const i = o.rows.findIndex((r) => r.id === row.id);
    if (i >= 0) o.rows[i] = { ...o.rows[i], status: row.status, acknowledged_at: row.acknowledged_at };
  }
}));

// ---- Who has seen a group shout ---------------------------------------------
const infoKey = ref<string | null>(null);
useEscape(() => !!infoKey.value, () => { infoKey.value = null; });
watch(selected, () => { infoKey.value = null; failed.value = ""; });
// The panel is teleported out of this view, so it would stay on screen after leaving.
onDeactivated(() => { infoKey.value = null; });
const info = computed(() => current.value?.entries.find((e) => e.key === infoKey.value) ?? null);
const infoMembers = computed(() => (current.value?.kind === "group" ? groupOf(current.value)?.members : [])?.filter((id) => id !== info.value?.senderId) ?? []);

function moveFocus(e: KeyboardEvent, step: number) {
  const row = e.target as HTMLElement;
  const next = step > 0 ? row.nextElementSibling : row.previousElementSibling;
  if (next instanceof HTMLButtonElement) next.focus();
}
</script>

<template>
  <!-- Nothing at all to list: one message in the middle of the page, not in the narrow column. -->
  <div v-if="!shown.length" data-conversations class="flex min-h-0 flex-1 flex-col">
    <LoadingRows v-if="loading || searching" />
    <EmptyState v-else :icon="matches ? SearchX : ScrollText" large :title="matches ? 'No shouts match' : 'No shouts yet'"
      :hint="matches ? 'Try another word or name.' : 'Every shout sent here is listed, with who saw it and when.'" />
  </div>

  <div v-else class="flex min-h-0 flex-1">
    <div class="flex w-[290px] shrink-0 flex-col border-r border-line">
      <div v-keep-scroll data-conversations class="min-h-0 flex-1 overflow-auto">
        <button v-for="c in shown" :key="c.key" type="button" :aria-current="c.key === selected || undefined"
          class="flex w-full items-center gap-2 border-b border-line-soft px-2.5 py-2 text-left hover:bg-slate-50"
          :class="c.key === selected ? 'bg-slate-100 hover:bg-slate-100' : ''" :title="heading(c)"
          @click="selected = c.key" @keydown.down.prevent="moveFocus($event, 1)" @keydown.up.prevent="moveFocus($event, -1)">
          <span v-if="c.kind === 'pair'" class="relative h-8 w-8 shrink-0">
            <UserAvatar :user="person(c.ids[0])" size-class="h-5 w-5" class="!absolute left-0 top-0" />
            <UserAvatar :user="person(c.ids[1])" size-class="h-5 w-5" class="!absolute bottom-0 right-0 rounded-full ring-2 ring-surface" />
          </span>
          <GroupAvatar v-else-if="c.kind === 'group'" :group="{ id: c.ids[0], name: c.names[0], avatar_url: groupOf(c)?.avatar_url }" size-class="h-8 w-8" />
          <UserAvatar v-else :user="person(c.ids[0])" size-class="h-8 w-8" />
          <span class="min-w-0 flex-1">
            <span class="flex items-baseline justify-between gap-2">
              <span class="truncate font-medium">{{ c.names[0] }}</span>
              <span class="shrink-0 text-2xs text-ink-muted">{{ chatTime(c.last.created_at) }}</span>
            </span>
            <span class="block truncate text-xs text-ink-muted">{{ subtitle(c) }}</span>
            <span class="block truncate text-xs text-ink-muted">{{ previewText(c.last.message) }}</span>
          </span>
        </button>
      </div>
      <div class="shrink-0 border-t border-line p-2">
        <AppButton variant="secondary" size="sm" class="w-full disabled:opacity-40" :disabled="!canLoadMore || loadingMore"
          :title="canLoadMore ? '' : 'Nothing older to load'" @click="$emit('loadMore')">
          {{ loadingMore ? "Loading…" : "Load 100 more" }}
        </AppButton>
      </div>
    </div>

    <div v-if="current" class="flex min-w-0 flex-1 flex-col">
      <h3 class="flex h-row shrink-0 items-center justify-between gap-3 border-b border-line px-3 text-base">
        <span class="min-w-0 truncate whitespace-pre font-semibold" :title="heading(current)">{{ heading(current) }}</span>
        <span class="shrink-0 text-2xs text-ink-muted">{{ current.entries.length }} {{ current.entries.length === 1 ? "message" : "messages" }}</span>
      </h3>
      <div ref="scroller" v-keep-scroll.end data-audit-thread class="min-h-0 flex-1 overflow-auto wallpaper px-[clamp(1.5rem,4%,3rem)] pb-6 pt-2">
        <div v-if="canLoadOlder || failed" class="flex flex-col items-center gap-1 pb-1">
          <button v-if="canLoadOlder" type="button" :disabled="fetching"
            class="rounded-full bg-surface px-3 py-1 text-xs font-medium text-slate-600 shadow-sm hover:bg-slate-100 disabled:opacity-50"
            @click="loadOlder">{{ fetching ? "Loading…" : "Load older for this conversation" }}</button>
          <p v-if="failed" role="alert" class="text-xs text-red-600 dark:text-red-400">{{ failed }}</p>
        </div>
        <template v-for="it in items" :key="it.entry.key">
          <div v-if="it.sep" class="my-2 flex justify-center">
            <span class="rounded-lg bg-surface/90 px-3 py-1 text-2xs font-medium uppercase text-ink-muted shadow-sm">{{ it.sep }}</span>
          </div>
          <MessageBubble :msg="it.msg" :first="it.first" :last="it.last" :sender-name="person(it.entry.senderId).full_name"
            plain :note="note(it.entry)" :note-action="current.kind === 'group'" :mark="isMatch(it.entry)"
            @note="infoKey = it.entry.key" />
        </template>
      </div>
    </div>

    <Teleport to="#app-main">
      <Transition name="side-panel">
        <AuditInfo v-if="info && current" :message="info.message" :sent-at="info.created_at" :rows="info.rows"
          :members="infoMembers" :people="users" :group-name="current.names[0]" @close="infoKey = null" />
      </Transition>
    </Teleport>
  </div>
</template>

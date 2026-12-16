<script setup lang="ts">
import { computed, ref } from "vue";
import { vKeepScroll } from "../lib/keepScroll";
import { ChevronDown, MessagesSquare, Radio } from "lucide-vue-next";
import GroupAvatar from "./GroupAvatar.vue";
import SearchBox from "./ui/SearchBox.vue";
import type { Profile } from "../lib/supabase";
import { SUPPORT } from "../lib/outside";
import EmptyState from "./ui/EmptyState.vue";
import LoadingRows from "./ui/LoadingRows.vue";
import { CloudOff, SearchX, Users } from "lucide-vue-next";
import { chatTime, type ChatGroup, type ChatMessage, type ChatTarget } from "../lib/thread";
import UserAvatar from "./UserAvatar.vue";
import ReceiptIcon from "./ReceiptIcon.vue";
import { previewText as preview } from "../lib/media";

const props = defineProps<{
  people: Profile[];
  groups: ChatGroup[];
  showGroups?: boolean;
  online: Set<string>;
  selected: ChatTarget | null;
  forTarget: (t: ChatTarget) => ChatMessage[];
  loading?: boolean; // the first fetch is still running
  failed?: boolean; // and it did not work
  pinned?: Profile | null; // "Shout support", listed above everything
  anytime?: Set<string>; // people who can be shouted while offline
}>();
const emit = defineEmits<{ select: [t: ChatTarget] }>();

const filterIcons = { all: MessagesSquare, online: Radio };

const query = ref("");
const filter = ref<"all" | "online">("all");

interface Row { target: ChatTarget; name: string; sub: string; user?: Profile; avatar_url?: string | null; last?: ChatMessage; online: boolean; anytime?: boolean; tag?: string }

const rows = computed<Row[]>(() => {
  const q = query.value.toLowerCase();
  const out: Row[] = [];
  for (const g of props.groups) {
    const t: ChatTarget = { kind: "group", id: g.id };
    const onlineCount = g.members.filter((m) => props.online.has(m)).length;
    out.push({ target: t, name: g.name, avatar_url: g.avatar_url, sub: `${onlineCount} of ${g.members.length} online`, last: props.forTarget(t).slice(-1)[0], online: onlineCount > 0 });
  }
  for (const u of props.people) {
    const t: ChatTarget = { kind: "user", id: u.id };
    out.push({ target: t, name: u.full_name, sub: u.department || u.org_name || "", tag: u.org_name, user: u, last: props.forTarget(t).slice(-1)[0],
      online: props.online.has(u.id), anytime: props.anytime?.has(u.id) });
  }
  return out
    .filter((r) => !q || [r.name, r.sub, r.tag ?? ""].some((s) => s.toLowerCase().includes(q)))
    .filter((r) => filter.value === "all" || r.online)
    // Recent conversations first, then online people, then alphabetical (WhatsApp ordering).
    .sort((a, b) =>
      (b.last ? Date.parse(b.last.created_at) : 0) - (a.last ? Date.parse(a.last.created_at) : 0) ||
      Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
});

// Groups and people are listed apart, each foldable. Without groups (plain senders) it is one plain list.
const FOLD_KEY = "oas-list-folded";
const folded = ref<string[]>(String(localStorage.getItem(FOLD_KEY) ?? "").split(",").filter(Boolean));
function fold(key: string) {
  folded.value = folded.value.includes(key) ? folded.value.filter((k) => k !== key) : [...folded.value, key];
  localStorage.setItem(FOLD_KEY, folded.value.join(","));
}
// The pinned entry stays put: it is above the sections, and the Online filter does not hide it.
const support = computed<Row | null>(() => {
  const u = props.pinned;
  if (!u || ![SUPPORT, u.full_name].some((s) => s.toLowerCase().includes(query.value.toLowerCase()))) return null;
  const t: ChatTarget = { kind: "user", id: u.id };
  return { target: t, name: SUPPORT, sub: u.full_name, user: u, last: props.forTarget(t).slice(-1)[0], online: props.online.has(u.id), anytime: true };
});
const sections = computed(() => {
  const top = support.value ? [{ key: "support", label: "", rows: [support.value], open: true }] : [];
  if (props.showGroups === false) return [...top, { key: "people", label: "", rows: rows.value, open: true }];
  // A search shows its matches, folded or not.
  const open = (key: string) => !!query.value || !folded.value.includes(key);
  return [...top, ...[["group", "groups", "Groups"], ["user", "people", "People"]]
    .map(([kind, key, label]) => ({ key, label, rows: rows.value.filter((r) => r.target.kind === kind), open: open(key) }))
    .filter((s) => s.rows.length)];
});

// Up and Down move between chats once one of them has focus, across the sections.
function moveFocus(e: KeyboardEvent, step: number) {
  const row = e.target as HTMLElement;
  const all = [...row.closest("[data-chats]")!.querySelectorAll<HTMLButtonElement>("button[data-chat]")];
  all[all.indexOf(row as HTMLButtonElement) + step]?.focus();
}

const isSel = (r: Row) => props.selected?.kind === r.target.kind && props.selected.id === r.target.id;
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="space-y-2 p-2">
      <SearchBox v-model="query" placeholder="Search chats" class="w-full" />
      <div class="flex gap-1.5 text-sm">
        <button v-for="f in ['all', 'online'] as const" :key="f"
          class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium capitalize"
          :class="filter === f ? 'bg-emerald-100 text-emerald-800 dark:text-emerald-400' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'"
          @click="filter = f"><component :is="filterIcons[f]" class="h-3 w-3" />{{ f }}</button>
      </div>
    </div>

    <div v-keep-scroll data-chats class="flex min-h-0 flex-1 flex-col overflow-auto [&>*]:shrink-0">
      <section v-for="s in sections" :key="s.key" :aria-label="s.label || undefined">
      <button v-if="s.label" type="button" :aria-expanded="s.open"
        class="sticky top-0 z-10 flex w-full items-center gap-1.5 border-b border-line-soft bg-surface px-2.5 py-1.5 text-xs font-semibold uppercase tracking-wide text-ink-muted hover:text-ink"
        @click="fold(s.key)">
        <ChevronDown class="h-3.5 w-3.5 transition-transform" :class="s.open ? '' : '-rotate-90'" />{{ s.label }}
        <span class="font-normal tabular-nums">· {{ s.rows.length }}</span>
      </button>
      <!-- Folding slides the rows away; they are only removed once it has finished. -->
      <Transition name="fold">
      <div v-if="s.open" class="fold">
      <div class="min-h-0 overflow-hidden">
      <button v-for="r in s.rows" :key="r.target.kind + r.target.id" type="button" data-chat
        class="flex w-full items-center gap-2 border-b border-slate-100 px-2.5 py-2 text-left hover:bg-slate-50"
        :class="isSel(r) ? 'bg-slate-100 hover:bg-slate-100' : ''" :aria-current="isSel(r) || undefined"
        @click="emit('select', r.target)" @keydown.down.prevent="moveFocus($event, 1)" @keydown.up.prevent="moveFocus($event, -1)">
        <UserAvatar v-if="r.user" :user="r.user" size-class="h-8 w-8" :class="r.online || r.anytime ? '' : 'opacity-50 grayscale'">
          <span v-if="r.online || !r.anytime" class="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-surface"
            :class="r.online ? 'bg-emerald-500' : 'bg-slate-300'" />
        </UserAvatar>
        <GroupAvatar v-else :group="{ id: r.target.id, name: r.name, avatar_url: r.avatar_url }" size-class="h-8 w-8" />
        <span class="min-w-0 flex-1">
          <span class="flex items-baseline justify-between gap-2">
            <span class="flex min-w-0 items-baseline gap-1.5">
              <span class="truncate text-sm font-medium" :class="r.user && !r.online && !r.anytime ? 'text-ink-muted' : 'text-slate-900'">{{ r.name }}</span>
              <!-- Whose organization, for someone outside mine (the line below says it when there is no message). -->
              <span v-if="r.tag && r.last" class="max-w-[7rem] shrink-0 truncate rounded bg-slate-100 px-1 text-2xs text-ink-muted">{{ r.tag }}</span>
            </span>
            <span v-if="r.last" class="shrink-0 text-2xs text-slate-500">{{ chatTime(r.last.created_at) }}</span>
          </span>
          <span class="flex items-center gap-1 text-xs text-slate-500">
            <template v-if="r.last">
              <!-- Ticks describe shouts I sent; a shout I received has none. -->
              <ReceiptIcon v-if="r.last.mine" :receipt="r.last.receipt" />
              <span class="truncate">{{ preview(r.last.message) }}</span>
            </template>
            <span v-else class="truncate">{{ r.sub }}</span>
          </span>
        </span>
      </button>
      </div>
      </div>
      </Transition>
      </section>
      <template v-if="!rows.length">
        <LoadingRows v-if="loading" />
        <EmptyState v-else-if="failed" :icon="CloudOff" title="Couldn't load the list" hint="Press the refresh button to try again." />
        <EmptyState v-else-if="query.trim()" :icon="SearchX" title="No chats match" />
        <EmptyState v-else :icon="Users"
          :title="filter === 'online' ? 'No one is online' : 'No chats yet'" />
      </template>
    </div>
  </div>
</template>

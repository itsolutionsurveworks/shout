<script setup lang="ts">
import { computed, ref } from "vue";
import { MessagesSquare, Radio, UsersRound } from "lucide-vue-next";
import GroupAvatar from "./GroupAvatar.vue";
import SearchBox from "./ui/SearchBox.vue";
import type { Profile } from "../lib/supabase";
import EmptyState from "./ui/EmptyState.vue";
import LoadingRows from "./ui/LoadingRows.vue";
import { CloudOff, MessageCircle, SearchX } from "lucide-vue-next";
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
}>();
const emit = defineEmits<{ select: [t: ChatTarget] }>();

const filterIcons = { all: MessagesSquare, online: Radio, groups: UsersRound };

const query = ref("");
const filter = ref<"all" | "online" | "groups">("all");

interface Row { target: ChatTarget; name: string; sub: string; user?: Profile; avatar_url?: string | null; last?: ChatMessage; online: boolean }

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
    out.push({ target: t, name: u.full_name, sub: u.department, user: u, last: props.forTarget(t).slice(-1)[0], online: props.online.has(u.id) });
  }
  return out
    .filter((r) => !q || r.name.toLowerCase().includes(q) || r.sub.toLowerCase().includes(q))
    .filter((r) => filter.value === "all" || (filter.value === "online" ? r.online : r.target.kind === "group"))
    // Recent conversations first, then online people, then alphabetical (WhatsApp ordering).
    .sort((a, b) =>
      (b.last ? Date.parse(b.last.created_at) : 0) - (a.last ? Date.parse(a.last.created_at) : 0) ||
      Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
});

// Up and Down move between chats once one of them has focus.
function moveFocus(e: KeyboardEvent, step: number) {
  const row = e.target as HTMLElement;
  const next = step > 0 ? row.nextElementSibling : row.previousElementSibling;
  if (next instanceof HTMLButtonElement) next.focus();
}

const isSel = (r: Row) => props.selected?.kind === r.target.kind && props.selected.id === r.target.id;
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="space-y-2 p-2">
      <SearchBox v-model="query" placeholder="Search chats" class="w-full" />
      <div class="flex gap-1.5 text-sm">
        <button v-for="f in (showGroups === false ? ['all', 'online'] : ['all', 'online', 'groups']) as ('all' | 'online' | 'groups')[]" :key="f"
          class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium capitalize"
          :class="filter === f ? 'bg-emerald-100 text-emerald-800 dark:text-emerald-400' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'"
          @click="filter = f"><component :is="filterIcons[f]" class="h-3 w-3" />{{ f }}</button>
      </div>
    </div>

    <div class="min-h-0 flex-1 overflow-auto">
      <button v-for="r in rows" :key="r.target.kind + r.target.id"
        class="flex w-full items-center gap-2 border-b border-slate-100 px-2.5 py-2 text-left hover:bg-slate-50"
        :class="isSel(r) ? 'bg-slate-100 hover:bg-slate-100' : ''" :aria-current="isSel(r) || undefined"
        @click="emit('select', r.target)" @keydown.down.prevent="moveFocus($event, 1)" @keydown.up.prevent="moveFocus($event, -1)">
        <UserAvatar v-if="r.user" :user="r.user" size-class="h-8 w-8" :class="r.online ? '' : 'opacity-50 grayscale'">
          <span class="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-surface"
            :class="r.online ? 'bg-emerald-500' : 'bg-slate-300'" />
        </UserAvatar>
        <GroupAvatar v-else :group="{ id: r.target.id, name: r.name, avatar_url: r.avatar_url }" size-class="h-8 w-8" />
        <span class="min-w-0 flex-1">
          <span class="flex items-baseline justify-between gap-2">
            <span class="truncate text-sm font-medium" :class="r.user && !r.online ? 'text-ink-muted' : 'text-slate-900'">{{ r.name }}</span>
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
      <template v-if="!rows.length">
        <LoadingRows v-if="loading" />
        <EmptyState v-else-if="failed" :icon="CloudOff" title="Couldn't load the list" hint="Press the refresh button to try again." />
        <EmptyState v-else-if="query.trim()" :icon="SearchX" title="No chats match" />
        <EmptyState v-else :icon="MessageCircle"
          :title="filter === 'online' ? 'No one is online' : filter === 'groups' ? 'No groups yet' : 'No chats yet'" />
      </template>
    </div>
  </div>
</template>

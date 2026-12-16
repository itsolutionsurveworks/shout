<script setup lang="ts">
// Groups and who is in them: the groups on the left, the chosen one's people on the right. Used for my own
// organization (AdminView) and, by a developer, for any other (OrganizationsView); the two differ only in
// where a change is written, which the caller does.
import { computed, onActivated, ref, watch } from "vue";
import { Plus, SearchX, UsersRound } from "lucide-vue-next";
import SearchBox from "./ui/SearchBox.vue";
import EmptyState from "./ui/EmptyState.vue";
import LoadingRows from "./ui/LoadingRows.vue";
import GroupAvatar from "./GroupAvatar.vue";
import UserAvatar from "./UserAvatar.vue";
import type { DirGroup } from "../lib/directory";
import type { Profile } from "../lib/supabase";
import { GROUP_NAME_MAX } from "../lib/limits";
import { vKeepScroll } from "../lib/keepScroll";

const props = defineProps<{
  groups: DirGroup[];
  users: Profile[]; // who can be put in a group
  loading?: boolean;
  add: (name: string) => Promise<string | undefined>; // gives the new group's id
  setMembers: (groupId: string, userIds: string[], add: boolean) => unknown;
  rename?: (group: DirGroup, name: string) => unknown; // the name is a box to type in when this is given
}>();

const groupQuery = ref("");
const memberQuery = ref("");
const newGroup = ref("");
const selectedId = ref<string | null>(null);
const shownGroups = computed(() => {
  const q = groupQuery.value.trim().toLowerCase();
  return props.groups.filter((g) => !q || g.name.toLowerCase().includes(q));
});
// The first group, until another is picked or the picked one disappears.
const selected = computed(() => props.groups.find((g) => g.id === selectedId.value) ?? props.groups[0] ?? null);
const count = (n: number) => `${n} ${n === 1 ? "member" : "members"}`;

// Members float to the top of the list, but the order is frozen while the list is in use. It is taken again
// only when the view is shown again, another group is picked, or the people arrive.
const order = ref<string[]>([]);
function takeOrder() {
  const g = selected.value;
  order.value = props.users.slice()
    .sort((a, b) => Number(g?.members.includes(b.id) ?? 0) - Number(g?.members.includes(a.id) ?? 0) || a.full_name.localeCompare(b.full_name))
    .map((u) => u.id);
}
watch([() => selected.value?.id, () => props.users.length], takeOrder, { immediate: true });
onActivated(takeOrder);
const rank = (id: string) => { const i = order.value.indexOf(id); return i === -1 ? Infinity : i; };
const people = computed(() => {
  const q = memberQuery.value.trim().toLowerCase();
  return props.users
    .filter((u) => !q || u.full_name.toLowerCase().includes(q) || (u.department ?? "").toLowerCase().includes(q))
    .slice()
    .sort((a, b) => rank(a.id) - rank(b.id) || a.full_name.localeCompare(b.full_name));
});

const allShown = computed(() => !!selected.value && people.value.length > 0 && people.value.every((u) => selected.value!.members.includes(u.id)));
// Acts only on the people currently visible after filtering.
function toggleAll() {
  const g = selected.value;
  if (!g) return;
  const ids = people.value.map((u) => u.id);
  void props.setMembers(g.id, allShown.value ? ids : ids.filter((id) => !g.members.includes(id)), !allShown.value);
}

async function addGroup() {
  const name = newGroup.value.trim();
  if (!name) return;
  newGroup.value = "";
  const id = await props.add(name);
  if (id) selectedId.value = id;
}
function renameGroup(e: Event) {
  const input = e.target as HTMLInputElement, g = selected.value, name = input.value.trim();
  if (!g || !name || name === g.name) { input.value = g?.name ?? ""; return; }
  void props.rename?.(g, name);
}
</script>

<template>
  <div class="flex min-h-0 flex-1 overflow-hidden">
    <!-- Pick a group (same rows as the chat list); create new ones at the bottom -->
    <div class="flex w-[290px] shrink-0 flex-col border-r border-line">
      <div class="flex shrink-0 items-center gap-2 border-b border-line p-2">
        <slot name="before-search" />
        <SearchBox v-model="groupQuery" placeholder="Search groups" class="min-w-0 flex-1" />
      </div>
      <div v-keep-scroll class="flex min-h-0 flex-1 flex-col overflow-auto [&>*]:shrink-0">
        <button v-for="g in shownGroups" :key="g.id" type="button" :aria-current="g.id === selected?.id || undefined"
          class="flex w-full items-center gap-2 border-b border-line-soft px-2.5 py-2 text-left"
          :class="g.id === selected?.id ? 'bg-slate-100' : 'hover:bg-surface-muted'"
          @click="selectedId = g.id">
          <GroupAvatar :group="g" size-class="h-8 w-8" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium text-slate-900" :title="g.name">{{ g.name }}</span>
            <span class="block text-xs text-ink-muted">{{ count(g.members.length) }}</span>
          </span>
        </button>
        <template v-if="!shownGroups.length">
          <LoadingRows v-if="loading" :rows="3" />
          <EmptyState v-else :icon="groups.length ? SearchX : UsersRound" :title="groups.length ? 'No group matches' : 'No groups yet'"
            :hint="groups.length ? undefined : 'Type a name below to create one.'" />
        </template>
      </div>
      <form class="flex shrink-0 gap-1.5 border-t border-line p-2" @submit.prevent="addGroup">
        <input v-model="newGroup" placeholder="New group name" :maxlength="GROUP_NAME_MAX" aria-label="New group name"
          class="h-control min-w-0 flex-1 rounded-md border border-line bg-surface px-2.5 text-sm placeholder:text-ink-faint focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500" />
        <button :disabled="!newGroup.trim()" title="Create group" aria-label="Create group"
          class="flex h-control w-8 shrink-0 items-center justify-center rounded-md bg-emerald-600 text-on-accent shadow-sm hover:bg-emerald-700 disabled:opacity-40">
          <Plus class="h-4 w-4" />
        </button>
      </form>
    </div>

    <!-- Manage the selected group's members -->
    <div v-if="selected" class="flex min-w-0 flex-1 flex-col">
      <div class="flex shrink-0 items-center gap-3 border-b border-line p-2">
        <SearchBox v-model="memberQuery" placeholder="Search people" class="w-[271px]" />
        <!-- The member count is under the name in the list on the left. -->
        <input v-if="rename" :key="selected.id" :value="selected.name" :maxlength="GROUP_NAME_MAX" aria-label="Group name" title="Rename group"
          class="ml-auto h-control min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 text-right text-base font-semibold text-ink hover:border-line focus:border-emerald-500 focus:bg-surface focus:outline-none"
          @change="renameGroup" @keydown.enter="($event.target as HTMLInputElement).blur()" />
        <h3 v-else class="ml-auto min-w-0 truncate text-right text-base font-semibold text-ink" :title="selected.name">{{ selected.name }}</h3>
        <label v-if="people.length" class="flex shrink-0 cursor-pointer items-center gap-1.5 pr-2 text-sm text-slate-600">
          <input type="checkbox" class="h-4 w-4 accent-emerald-600" :checked="allShown" @change="toggleAll" />
          All
        </label>
      </div>
      <div v-keep-scroll class="flex min-h-0 flex-1 flex-col overflow-auto [&>*]:shrink-0">
        <label v-for="u in people" :key="u.id"
          class="flex cursor-pointer items-center gap-3 border-b border-line-soft px-4 py-1.5 last:border-0 hover:bg-surface-muted">
          <UserAvatar :user="u" size-class="h-8 w-8" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium text-slate-900">{{ u.full_name }}</span>
            <span class="block truncate text-xs text-ink-muted">{{ u.department || u.username || u.email }}</span>
          </span>
          <input type="checkbox" class="h-4 w-4 shrink-0 accent-emerald-600" :checked="selected.members.includes(u.id)"
            @change="setMembers(selected.id, [u.id], !selected.members.includes(u.id))" />
        </label>
        <EmptyState v-if="!people.length" :icon="SearchX" title="No people found" />
      </div>
    </div>
    <div v-else class="flex min-w-0 flex-1 flex-col">
      <EmptyState :icon="UsersRound" large :title="groups.length ? 'Select a group' : 'No groups yet'"
        :hint="groups.length ? undefined : 'Create a group to add people to it.'" />
    </div>
  </div>
</template>

<script setup lang="ts">
// The Users section of Manage: everyone in the organization, their names, departments and roles. Kept alive
// (AdminView), so the search, filter, page and scroll position are still there on return.
import { computed, ref, watch } from "vue";
import { ChevronLeft, ChevronRight, CloudOff, SearchX } from "lucide-vue-next";
import EmptyState from "../ui/EmptyState.vue";
import LoadingRows from "../ui/LoadingRows.vue";
import PageToolbar from "../ui/PageToolbar.vue";
import AppSelect from "../ui/AppSelect.vue";
import AppToast from "../ui/AppToast.vue";
import ScrollHint from "../ScrollHint.vue";
import UserAvatar from "../UserAvatar.vue";
import { supabase, type Profile, type Role } from "../../lib/supabase";
import { people as users, directoryLoading, directoryFailed, loadDirectory, patchPerson } from "../../lib/directory";
import { onlineIds } from "../../lib/presence";
import { useToast } from "../../lib/toast";

const props = defineProps<{ meId: string; canManage: boolean }>();

const userQuery = ref("");
type StatusFilter = "all" | "online" | "offline";
const statusFilter = ref<StatusFilter>("all");
const statusOptions: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "online", label: "Online" },
  { key: "offline", label: "Offline" },
];
const { toast, show: showToast } = useToast();
// Placeholders show only until the first fetch ends, and only when nothing is saved yet.
const peopleLoading = directoryLoading;
const peopleFailed = directoryFailed;
const err = ref("");
const quietLoad = () => loadDirectory().catch((e) => console.error("Load failed", e));

async function updateUser(u: Profile, patch: Partial<{ full_name: string; role: Role; department: string }>) {
  const { error } = await supabase.from("profiles").update(patch).eq("id", u.id);
  err.value = error?.message ?? "";
  if (!error) {
    patchPerson(u.id, patch);
    showToast(`Saved ${u.full_name}`, { ms: 2000 });
  } else void quietLoad(); // puts the stored value back in the field
}

function changeDepartment(u: Profile, e: Event) {
  const input = e.target as HTMLInputElement;
  const department = input.value.trim();
  if (!department || department === u.department) {
    input.value = u.department;
    return;
  }
  updateUser(u, { department });
}

// Admin renames a user; empty names are ignored and the field snaps back to the stored value.
function renameUser(u: Profile, e: Event) {
  const input = e.target as HTMLInputElement;
  const name = input.value.trim();
  if (!name || name === u.full_name) {
    input.value = u.full_name;
    return;
  }
  updateUser(u, { full_name: name });
}

const shownUsers = computed(() => {
  const q = userQuery.value.trim().toLowerCase();
  return users.value.filter((u) => {
    if (statusFilter.value === "online" && !onlineIds.value.has(u.id)) return false;
    if (statusFilter.value === "offline" && onlineIds.value.has(u.id)) return false;
    return !q || u.full_name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || (u.username ?? "").includes(q) || (u.department ?? "").toLowerCase().includes(q);
  });
});
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
// Why a role can't be edited here, if it can't.
// What a person's role can be changed to. A role that is locked is listed too, so that it can be shown.
const roleOptions = (u: Profile) => [
  ...(u.role === "developer" ? [{ value: "developer", label: "dev" }] : []),
  ...(u.role === "owner" ? [{ value: "owner", label: "creator" }] : []),
  ...(props.canManage || u.role === "admin" ? [{ value: "admin", label: "admin" }] : []),
  { value: "sender", label: "sender" }, { value: "receiver", label: "receiver" },
] as { value: Role; label: string }[];
const roleLock = (u: Profile) =>
  u.role === "developer" ? "Developer roles are changed in the Supabase dashboard"
    : u.role === "owner" ? "The creator's role can't be changed"
    : u.id === props.meId ? "You can't change your own role"
    : u.role === "admin" && !props.canManage ? "Only the creator can change an admin's role" : "";
const PAGE_SIZE = 20;
const usersPage = ref(0);
const usersPageCount = computed(() => Math.max(1, Math.ceil(shownUsers.value.length / PAGE_SIZE)));
const pagedUsers = computed(() => shownUsers.value.slice(usersPage.value * PAGE_SIZE, (usersPage.value + 1) * PAGE_SIZE));
watch([userQuery, statusFilter], () => { usersPage.value = 0; });
watch(usersPageCount, (c) => { if (usersPage.value > c - 1) usersPage.value = c - 1; });
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
    <p v-if="err" role="alert" class="flex shrink-0 items-center gap-2 bg-red-50 px-3 py-2 text-sm text-red-600 dark:text-red-400">
      <span class="min-w-0 flex-1">{{ err }}</span>
      <button type="button" class="shrink-0 font-medium hover:underline" @click="err = ''">Dismiss</button>
    </p>
    <PageToolbar v-model="userQuery" placeholder="Search people">
      <div class="flex shrink-0 gap-1" role="group" aria-label="Status">
        <button v-for="o in statusOptions" :key="o.key" type="button" :aria-pressed="statusFilter === o.key"
          class="rounded-full px-2.5 py-1 text-sm font-medium"
          :class="statusFilter === o.key ? 'bg-emerald-100 text-emerald-800 dark:text-emerald-400' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'"
          @click="statusFilter = o.key">{{ o.label }}</button>
      </div>
      <template #end>
        <span class="pr-1 text-xs tabular-nums text-ink-muted">
          {{ shownUsers.length === users.length ? count(users.length, "person", "people") : `${shownUsers.length} of ${users.length}` }}
        </span>
      </template>
    </PageToolbar>
    <ScrollHint>
      <table class="w-full table-fixed text-sm">
        <thead class="sticky top-0 z-10 bg-surface">
          <tr class="text-left text-xs uppercase tracking-wide text-ink-muted">
            <th class="w-[44%] px-3 py-2 font-medium">User</th>
            <th class="w-[23%] px-2 py-2 font-medium">Department</th>
            <th class="w-[18%] px-2 py-2 font-medium">Role</th>
            <th class="w-[15%] px-3 py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="u in pagedUsers" :key="u.id" class="border-b border-line-soft last:border-0 hover:bg-surface-muted">
            <td class="px-3 py-1.5">
              <span class="flex items-center gap-2.5">
                <UserAvatar :user="u" size-class="h-8 w-8" />
                <span class="min-w-0 flex-1">
                  <input :value="u.full_name" title="Edit name" aria-label="Edit name"
                    class="-mx-1 block w-[calc(100%+0.5rem)] truncate rounded border border-transparent bg-transparent px-1 text-sm font-medium text-slate-900 hover:border-line hover:bg-surface focus:border-emerald-500 focus:bg-surface focus:outline-none"
                    @change="renameUser(u, $event)" @keydown.enter="($event.target as HTMLInputElement).blur()" />
                  <span class="block truncate px-px text-xs text-ink-muted">{{ u.username || u.email }}</span>
                </span>
              </span>
            </td>
            <!-- Department and role read as plain text until pointed at or focused. -->
            <td class="px-2 py-1.5">
              <input :value="u.department" aria-label="Department" title="Edit department"
                class="h-control w-full truncate rounded-md border border-transparent bg-transparent px-2 text-sm hover:border-line hover:bg-surface focus:border-emerald-500 focus:bg-surface focus:outline-none"
                @change="changeDepartment(u, $event)" @keydown.enter="($event.target as HTMLInputElement).blur()" />
            </td>
            <td class="px-2 py-1.5">
              <!-- Developer role is managed only in the Supabase dashboard: shown read-only here.
                   Your own role is read-only too, so an admin cannot lock themselves out. -->
              <AppSelect :model-value="u.role" :options="roleOptions(u)" :disabled="!!roleLock(u)" :title="roleLock(u) || 'Change role'" label="Role" class="w-full"
                @update:model-value="updateUser(u, { role: $event as Role })" />
            </td>
            <td class="px-3 py-1.5">
              <span class="flex items-center gap-1.5 text-sm" :class="onlineIds.has(u.id) ? 'text-emerald-700 dark:text-emerald-400' : 'text-ink-muted'">
                <span class="h-2 w-2 rounded-full" :class="onlineIds.has(u.id) ? 'bg-emerald-500' : 'bg-slate-300'" />
                {{ onlineIds.has(u.id) ? "Online" : "Offline" }}
              </span>
            </td>
          </tr>
        </tbody>
      </table>
      <template v-if="!shownUsers.length">
        <LoadingRows v-if="peopleLoading" />
        <EmptyState v-else-if="peopleFailed && !users.length" :icon="CloudOff" title="Couldn't load the list" hint="Press the refresh button to try again." />
        <EmptyState v-else :icon="SearchX" title="No people found" />
      </template>
    </ScrollHint>
    <div v-if="shownUsers.length > PAGE_SIZE" class="flex shrink-0 items-center justify-between border-t border-line px-3 py-1.5 text-xs text-ink-muted">
      <span class="tabular-nums">{{ usersPage * PAGE_SIZE + 1 }}–{{ Math.min((usersPage + 1) * PAGE_SIZE, shownUsers.length) }} of {{ shownUsers.length }}</span>
      <div class="flex items-center gap-1">
        <button :disabled="usersPage === 0" title="Previous page" aria-label="Previous page" @click="usersPage--"
          class="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-slate-600 hover:bg-slate-100 disabled:opacity-40">
          <ChevronLeft class="h-4 w-4" />
        </button>
        <span class="px-2 tabular-nums">Page {{ usersPage + 1 }} of {{ usersPageCount }}</span>
        <button :disabled="usersPage >= usersPageCount - 1" title="Next page" aria-label="Next page" @click="usersPage++"
          class="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-slate-600 hover:bg-slate-100 disabled:opacity-40">
          <ChevronRight class="h-4 w-4" />
        </button>
      </div>
    </div>
    <AppToast :toast="toast" />
  </div>
</template>

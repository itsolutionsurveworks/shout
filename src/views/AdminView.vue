<script setup lang="ts">
import { computed, onActivated, onDeactivated, onUnmounted, provide, reactive, ref, watch } from "vue";
import { Building2, Code, PanelLeftClose, PanelLeftOpen, ScrollText, UserPlus, UserRound, UsersRound } from "lucide-vue-next";
import { supabase, type HeaderMessage } from "../lib/supabase";
import DevPanel from "../components/dev/DevPanel.vue";
import UsersSection from "../components/manage/UsersSection.vue";
import AuditSection from "../components/manage/AuditSection.vue";
import type { ThemeKey } from "../lib/themes";
import { onRefresh } from "../lib/refresh";
import { people as users, groups, directoryLoading, loadDirectory, mergeGroup } from "../lib/directory";
import { forgetAuditLog, startAuditLog } from "../lib/auditLog";
import OrgCard, { ORG_CARD } from "../components/OrgCard.vue";
import GroupsPanel from "../components/GroupsPanel.vue";
import MembersView from "./MembersView.vue";
import OrganizationsView from "./OrganizationsView.vue";
import { ensureEveryone, loadEveryone } from "../lib/outside";

// isDev: the signed-in user has the developer role, so the Dev section is listed.
// isOwner: the creator of the organization, who adds Members and the audit log (but not Dev).
const props = defineProps<{ isDev: boolean; isOwner?: boolean; headerMessage: HeaderMessage | null; themeKey: ThemeKey; meId: string }>();
const canAudit = computed(() => props.isDev || !!props.isOwner);
const canManage = computed(() => props.isDev || !!props.isOwner);
const emit = defineEmits<{ headerSaved: [value: HeaderMessage]; themeSaved: [value: ThemeKey] }>();

// The signed-in admin's organization and how many people it holds (developers see every organization's people).
const myOrgId = computed(() => users.value.find((u) => u.id === props.meId)?.org_id ?? null);
// Developer accounts take no seat.
const seatsUsed = computed(() => users.value.filter((u) => myOrgId.value && u.org_id === myOrgId.value && u.role !== "developer").length);
provide(ORG_CARD, reactive({ seatsUsed, isOwner: canManage }));
const err = ref(""); // a change in Groups that did not save

// Same frame as the People tab: a list on the left, the selected section on the right. A section stays as it
// was left until the app is closed: search, selection, scroll position and all.
const section = ref<"users" | "groups" | "members" | "audit" | "organizations" | "dev">("users");
watch(section, () => { err.value = ""; });
// A creator who hands the role over loses the Members tool and the audit log while looking at one.
watch(canAudit, (can) => {
  if (can) return startAuditLog();
  forgetAuditLog();
  if (section.value === "members" || section.value === "audit") section.value = "users";
}, { immediate: true });
// For background triggers: failures are logged, not thrown.
const quietLoad = () => loadDirectory().catch((e) => console.error("Load failed", e));

async function addGroup(name: string) {
  const { data, error } = await supabase.from("groups").insert({ name })
    .select("id, name, avatar_url, created_by").single();
  err.value = error?.message ?? "";
  if (data) mergeGroup({ ...data, members: [] });
  return data?.id as string | undefined;
}

// Ticks change at once; the server is told afterwards, and a failure reloads the true state.
// One request for any number of people ("All" uses the same path as a single tick).
async function setMembers(groupId: string, userIds: string[], add: boolean) {
  if (!userIds.length) return;
  const group = groups.value.find((g) => g.id === groupId);
  if (group) {
    const others = group.members.filter((id) => !userIds.includes(id));
    group.members = add ? [...others, ...userIds] : others;
  }
  const req = supabase.from("group_members");
  const { error } = add
    ? await req.insert(userIds.map((user_id) => ({ group_id: groupId, user_id })))
    : await req.delete().eq("group_id", groupId).in("user_id", userIds);
  err.value = error?.message ?? "";
  if (error) void quietLoad();
}

const nav = computed(() => [
  { key: "users" as const, label: "Users", icon: UserRound, count: users.value.length },
  { key: "groups" as const, label: "Groups", icon: UsersRound, count: groups.value.length },
  // Creators and developers: add and manage people. Admins keep the tools they have always had.
  ...(canManage.value ? [{ key: "members" as const, label: "Members", icon: UserPlus, count: null }] : []),
  // The audit log is for creators (their organization) and developers; the Dev panel for developers only.
  // Admins never fetch notifications of other people.
  ...(canAudit.value ? [{ key: "audit" as const, label: "Audit log", icon: ScrollText, count: null }] : []),
  ...(props.isDev ? [{ key: "organizations" as const, label: "Organizations", icon: Building2, count: null },
    { key: "dev" as const, label: "Dev", icon: Code, count: null }] : []),
]);

// The side menu shows only its icons until it is opened. Kept on this computer, outside the data cache.
const MENU_KEY = "oas-menu";
const collapsed = ref(localStorage.getItem(MENU_KEY) !== "open");
watch(collapsed, (value) => localStorage.setItem(MENU_KEY, value ? "collapsed" : "open"));

// Runs on every return to the tab (KeepAlive). Each section does the same for itself.
let offRefresh: (() => void) | null = null;
onActivated(() => {
  offRefresh = onRefresh(async () => { await loadDirectory(); if (props.isDev) await loadEveryone(); });
  // Read on arriving here, so the Dev section opens with it.
  if (props.isDev) void ensureEveryone().catch((e) => console.error("Load failed", e));
});
onDeactivated(() => offRefresh?.());
onUnmounted(() => {
  offRefresh?.();
  forgetAuditLog();
});
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1">
    <!-- Side menu. Open, its width matches the two tabs above it (see App.vue). Collapsed, it shows
         icons only, each named by a tooltip. -->
    <aside class="flex shrink-0 flex-col border-r border-line bg-surface" :class="collapsed ? 'w-14' : 'w-[12.5rem]'">
      <nav class="flex min-h-0 flex-1 flex-col gap-0.5 p-2">
        <button v-for="n in nav" :key="n.key" type="button" :aria-current="section === n.key ? 'page' : undefined"
          class="group relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors"
          :class="collapsed ? 'justify-center' : section === n.key
            ? 'bg-emerald-50 font-semibold text-emerald-800 dark:text-emerald-400'
            : 'font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900'"
          @click="section = n.key">
          <component :is="n.icon" class="h-5 w-5 shrink-0"
            :class="section === n.key ? 'text-emerald-600 dark:text-emerald-400' : 'text-ink-faint group-hover:text-slate-900'" />
          <span v-if="collapsed" role="tooltip" class="pointer-events-none absolute left-full top-1/2 z-30 ml-3 -translate-y-1/2 whitespace-nowrap rounded-md bg-neutral-800 px-2 py-1 text-xs font-medium text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
            {{ n.label }}{{ n.count != null ? ` · ${n.count}` : "" }}
          </span>
          <template v-else>
            <span class="min-w-0 flex-1 truncate">{{ n.label }}</span>
            <span v-if="n.count != null"
              class="shrink-0 rounded-full px-2 py-0.5 text-2xs font-semibold tabular-nums"
              :class="section === n.key ? 'bg-emerald-100 text-emerald-800 dark:text-emerald-400' : 'bg-slate-100 text-slate-600'">{{ n.count }}</span>
          </template>
        </button>
      </nav>
      <button type="button" :aria-label="collapsed ? 'Expand menu' : 'Collapse menu'" :aria-expanded="!collapsed"
        class="group relative m-2 flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-slate-500 hover:text-slate-900"
        :class="collapsed ? 'justify-center' : 'hover:bg-slate-100'" @click="collapsed = !collapsed">
        <component :is="collapsed ? PanelLeftOpen : PanelLeftClose" class="h-5 w-5 shrink-0" />
        <span v-if="collapsed" role="tooltip" class="pointer-events-none absolute left-full top-1/2 z-30 ml-3 -translate-y-1/2 whitespace-nowrap rounded-md bg-neutral-800 px-2 py-1 text-xs font-medium text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">Expand menu</span>
        <span v-else>Collapse</span>
      </button>
    </aside>

    <!-- Right content: each section fills the window, its toolbar on top. No boxes: this is an app. -->
    <section class="flex min-w-0 flex-1 flex-col bg-surface">
      <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
        <p v-if="err" role="alert" class="flex shrink-0 items-center gap-2 bg-red-50 px-3 py-2 text-sm text-red-600 dark:text-red-400">
          <span class="min-w-0 flex-1">{{ err }}</span>
          <button type="button" class="shrink-0 font-medium hover:underline" @click="err = ''">Dismiss</button>
        </p>

        <!-- Each section is kept alive, so coming back to it loads nothing and loses nothing. -->
        <KeepAlive>
          <UsersSection v-if="section === 'users'" :me-id="meId" :can-manage="canManage" />

          <GroupsPanel v-else-if="section === 'groups'" :groups="groups" :users="users" :loading="directoryLoading" :add="addGroup" :set-members="setMembers">
            <template #before-search><OrgCard /></template>
          </GroupsPanel>

          <!-- Members (creators and developers) -->
          <MembersView v-else-if="section === 'members' && canManage" :users="users" :me-id="meId" :seats-used="seatsUsed" :is-creator="isOwner" :is-dev="isDev" />

          <!-- Organizations and Dev (developers only) -->
          <OrganizationsView v-else-if="section === 'organizations' && isDev" :me-id="meId" />
          <DevPanel v-else-if="section === 'dev' && isDev" :header-message="headerMessage" :theme-key="themeKey" :users="users" :me-id="meId"
            @header-saved="emit('headerSaved', $event)" @theme-saved="emit('themeSaved', $event)" />

          <AuditSection v-else-if="section === 'audit' && canAudit" :is-dev="isDev" />
        </KeepAlive>
      </div>
    </section>
  </div>
</template>

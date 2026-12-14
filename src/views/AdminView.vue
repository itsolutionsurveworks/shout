<script setup lang="ts">
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from "vue";
import { ChevronDown, ChevronLeft, ChevronRight, Code, PanelLeftClose, PanelLeftOpen, Plus, ScrollText, UserRound, UsersRound, CloudOff, SearchX } from "lucide-vue-next";
import EmptyState from "../components/ui/EmptyState.vue";
import LoadingRows from "../components/ui/LoadingRows.vue";
import { listen, supabase, type HeaderMessage, type Profile, type Role } from "../lib/supabase";
import DevPanel from "../components/dev/DevPanel.vue";
import AuditChats from "../components/audit/AuditChats.vue";
import { LOG_COLUMNS } from "../components/audit/conversations";
import { shortDate } from "../lib/thread";
import type { ThemeKey } from "../lib/themes";
import { onlineIds } from "../lib/presence";
import { onRefresh } from "../lib/refresh";
import { onActive } from "../lib/active";
import { cached, isFresh, markFetched, MINUTES } from "../lib/cache";
import { aggregateReceipt, receiptLabel, type Receipt } from "../lib/receipts";
import ReceiptIcon from "../components/ReceiptIcon.vue";
import UserAvatar from "../components/UserAvatar.vue";
import ScrollHint from "../components/ScrollHint.vue";
import AuditInfo from "../components/AuditInfo.vue";
import MessageContent from "../components/MessageContent.vue";
import AppToast from "../components/ui/AppToast.vue";
import { useToast } from "../lib/toast";
import { useEscape } from "../lib/dismiss";
import { GROUP_NAME_MAX } from "../lib/limits";
import GroupAvatar from "../components/GroupAvatar.vue";
import AppButton from "../components/ui/AppButton.vue";
import SearchBox from "../components/ui/SearchBox.vue";

// isDev: the signed-in user has the developer role, so the Dev section is listed.
const props = defineProps<{ isDev: boolean; headerMessage: HeaderMessage | null; themeKey: ThemeKey; meId: string }>();
const emit = defineEmits<{ headerSaved: [value: HeaderMessage]; themeSaved: [value: ThemeKey] }>();

// Cached so the admin lists show instantly; a failed reload leaves the cached copy on screen.
const users = cached<Profile[]>("admin:users", []);
const groups = cached<{ id: string; name: string; avatar_url?: string | null; members: string[] }[]>("admin:groups", []);
// The default audit log is cached. A search result is kept separately so it is never saved as "last known".
const logs = cached<any[]>("admin:logs", []);
const searchLogs = ref<any[] | null>(null);
const shownLogs = computed(() => searchLogs.value ?? logs.value);
const newGroup = ref("");
const err = ref("");
const selectedGroupId = ref<string | null>(null);
const memberQuery = ref("");

// Same frame as the People tab: a list on the left, the selected section on the right.
const section = ref<"users" | "groups" | "audit" | "dev">("users");
// Each section has its own search box, so a term typed in one never filters another.
const userQuery = ref("");
const groupQuery = ref("");
const auditQuery = ref("");
// The audit search that is on screen: it changes only when Search is pressed (or the box is cleared).
const searchedTerm = ref("");

type StatusFilter = "all" | "online" | "offline";
const statusFilter = ref<StatusFilter>("all");
const statusOptions: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "online", label: "Online" },
  { key: "offline", label: "Offline" },
];
const { toast, show: showToast } = useToast();
// Placeholders show only until the first fetch ends, and only when nothing is saved yet.
const peopleLoading = ref(!users.value.length);
const peopleFailed = ref(false);

// Throws when a request fails (the refresh button reports it); the cached lists stay on screen.
async function load(withLogs = true) {
  const [u, g] = await Promise.all([
    supabase.from("profiles").select("*").order("full_name"),
    supabase.from("groups").select("id, name, avatar_url, group_members(user_id)").order("name"),
  ]);
  peopleLoading.value = false;
  peopleFailed.value = !!(u.error || g.error);
  if (u.error) throw u.error;
  if (g.error) throw g.error;
  markFetched("admin:people");
  users.value = (u.data ?? []) as Profile[];
  groups.value = (g.data ?? []).map((x: any) => ({
    id: x.id, name: x.name, avatar_url: x.avatar_url, members: x.group_members.map((m: any) => m.user_id),
  }));
  if (!groups.value.some((g) => g.id === selectedGroupId.value)) {
    selectedGroupId.value = groups.value[0]?.id ?? null;
  }
  if (withLogs && auditShown()) await loadLogs();
}
// The audit log is fetched only for developers, and only while its tab is open.
const auditShown = () => props.isDev && section.value === "audit";
// New shouts arrive live, so reopening the tab refetches only when the log has aged.
watch(section, (v) => {
  err.value = "";
  if (v === "audit" && props.isDev && !isFresh("admin:logs", ADMIN_TTL)) void loadLogs();
});
// For background triggers (timers, realtime, focus): failures are logged, not thrown.
function quietLoad() {
  return load().catch((e) => console.error("Load failed", e));
}

// Audit log: the newest LOG_LIMIT rows when nothing is searched; otherwise a database-wide
// search over every message (plus people and group names), capped at SEARCH_LIMIT rows.
// Entries = audit lines (one per send). Rows are fetched in pages until enough entries exist:
// a group shout is one row per recipient, so 200 entries can need far more than 200 rows.
// Egress: 100 entries per step, fetched in pages of 100 rows; searches are capped at 300 rows.
const LOG_STEP = 100;
const logLimit = ref(LOG_STEP); // developers can raise this with "Load more"
const ROW_PAGE = 100;
const MAX_SEARCH_ROWS = 300; // safety cap for database-wide searches
const searchCapped = ref(false);
const searching = ref(false);
const logsLoading = ref(!logs.value.length && !isFresh("admin:logs", 5 * MINUTES));
let logReq = 0;
const batchKey = (n: any) => n.batch_id ?? n.id;
async function loadLogs() {
  const my = ++logReq;
  const term = searchedTerm.value;
  err.value = "";
  searching.value = !!term;
  let filter: string | null = null;
  if (term) {
    const lower = term.toLowerCase();
    // Values inside an or() filter are quoted; escape backslashes and quotes.
    const esc = (s: string) => s.replace(/[\\"]/g, "\\$&");
    const people = users.value.filter((u) => u.full_name.toLowerCase().includes(lower)).map((u) => u.id);
    const grps = groups.value.filter((g) => g.name.toLowerCase().includes(lower)).map((g) => g.id);
    const clauses = [`message.ilike."*${esc(term)}*"`];
    if (people.length) clauses.push(`sender_id.in.(${people.join(",")})`, `recipient_id.in.(${people.join(",")})`);
    if (grps.length) clauses.push(`group_id.in.(${grps.join(",")})`);
    filter = clauses.join(",");
  }
  const rows: any[] = [];
  for (let from = 0; ; from += ROW_PAGE) {
    let req = supabase
      .from("notifications")
      .select(LOG_COLUMNS)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, from + ROW_PAGE - 1);
    if (filter) req = req.or(filter);
    const { data, error } = await req;
    if (my !== logReq) return; // a newer search has started
    if (error) { err.value = error.message; searching.value = false; logsLoading.value = false; return; }
    rows.push(...(data ?? []));
    if ((data ?? []).length < ROW_PAGE) break;                     // no more rows
    if (!term && new Set(rows.map(batchKey)).size > logLimit.value) break; // enough entries; one extra so the last is complete
    if (term && rows.length >= MAX_SEARCH_ROWS) break;
  }
  searching.value = false;
  logsLoading.value = false;
  searchCapped.value = !!term && rows.length >= MAX_SEARCH_ROWS;
  if (term) searchLogs.value = rows;
  else {
    searchLogs.value = null;
    logs.value = rows;
    markFetched("admin:logs");
  }
}
// Egress: an audit search runs on Enter or the Search button, not on every keystroke. Clearing the box
// goes back to the newest entries, which stayed up to date underneath, so nothing is fetched.
function runSearch() {
  const term = auditQuery.value.trim();
  if (!auditShown() || !term) return;
  searchedTerm.value = term;
  page.value = 0;
  void loadLogs();
}
watch(auditQuery, (v) => {
  if (v.trim()) return;
  logReq++; // drop a search still in flight
  searchedTerm.value = "";
  searchLogs.value = null;
  searchCapped.value = searching.value = false;
  page.value = 0;
});

async function updateUser(u: Profile, patch: Partial<{ full_name: string; role: Role; department: string }>) {
  const { error } = await supabase.from("profiles").update(patch).eq("id", u.id);
  err.value = error?.message ?? "";
  if (!error) {
    Object.assign(u, patch);
    showToast(`Saved ${u.full_name}`, { ms: 2000 });
  }
  quietLoad(); // on failure this also puts the stored value back in the field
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

async function addGroup() {
  if (!newGroup.value.trim()) return;
  const { error } = await supabase.from("groups").insert({ name: newGroup.value.trim() });
  err.value = error?.message ?? "";
  newGroup.value = "";
  quietLoad();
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
  if (error) quietLoad();
}
const toggleMember = (groupId: string, userId: string, isMember: boolean) => setMembers(groupId, [userId], !isMember);

const shownUsers = computed(() => {
  const q = userQuery.value.trim().toLowerCase();
  return users.value.filter((u) => {
    if (statusFilter.value === "online" && !onlineIds.value.has(u.id)) return false;
    if (statusFilter.value === "offline" && onlineIds.value.has(u.id)) return false;
    return !q || u.full_name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || (u.department ?? "").toLowerCase().includes(q);
  });
});
const shownGroups = computed(() => {
  const q = groupQuery.value.trim().toLowerCase();
  return groups.value.filter((g) => !q || g.name.toLowerCase().includes(q));
});
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
// Why a role can't be edited here, if it can't.
const roleLock = (u: Profile) =>
  u.role === "developer" ? "Developer roles are changed in the Supabase dashboard" : u.id === props.meId ? "You can't change your own role" : "";
const selectedGroup = computed(() => groups.value.find((g) => g.id === selectedGroupId.value) ?? null);
const allShownSelected = computed(() => {
  const g = selectedGroup.value;
  return !!g && groupPeople.value.length > 0 && groupPeople.value.every((u) => g.members.includes(u.id));
});
// Acts only on the people currently visible after filtering.
function toggleAllShown() {
  const g = selectedGroup.value;
  if (!g) return;
  const ids = groupPeople.value.map((u) => u.id);
  if (allShownSelected.value) setMembers(g.id, ids, false);
  else setMembers(g.id, ids.filter((id) => !g.members.includes(id)), true);
}
// Members float to the top of the list, but the order is frozen while the list is in use.
// It is re-captured only when the view is shown again or another group is picked.
const memberOrder = ref<string[]>([]);
function snapshotMemberOrder() {
  const g = selectedGroup.value;
  memberOrder.value = users.value
    .slice()
    .sort((a, b) => Number(g?.members.includes(b.id) ?? 0) - Number(g?.members.includes(a.id) ?? 0)
      || a.full_name.localeCompare(b.full_name))
    .map((u) => u.id);
}
const rank = (id: string) => {
  const i = memberOrder.value.indexOf(id);
  return i === -1 ? Infinity : i;
};
const groupPeople = computed(() => {
  const mq = memberQuery.value.trim().toLowerCase();
  return users.value
    .filter((u) => !mq || u.full_name.toLowerCase().includes(mq) || (u.department ?? "").toLowerCase().includes(mq))
    .slice()
    .sort((a, b) => {
      const ra = rank(a.id), rb = rank(b.id);
      if (ra !== rb) return ra < rb ? -1 : 1;
      return a.full_name.localeCompare(b.full_name);
    });
});
// One audit line per send: rows sharing a batch_id (a group shout) collapse into a single entry.
interface AuditRow {
  key: string;
  created_at: string;
  sender: any;
  to: string;
  toSub: string | null;
  message: string;
  receipt: Receipt;
  latency: string;
  // Group shouts only: the raw per-recipient rows and the group, for the "Show" panel.
  group: { name: string; members: string[] } | null;
  rows: any[];
}
const auditInfoKey = ref<string | null>(null);
useEscape(() => !!auditInfoKey.value, () => { auditInfoKey.value = null; });
const auditInfoRow = computed(() => auditRows.value.find((r) => r.key === auditInfoKey.value) ?? null);
// Time cell: today = time; yesterday = "Yesterday" over the time; anything older = date over the time.
function auditTime(iso: string): { top: string; bottom: string | null } {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const today = new Date().toDateString();
  if (d.toDateString() === today) return { top: time, bottom: null };
  const yesterday = new Date(Date.now() - 864e5).toDateString();
  if (d.toDateString() === yesterday) return { top: "Yesterday", bottom: time };
  return { top: shortDate(d), bottom: time };
}
function latencyOf(rs: any[]): string {
  const acked = rs.filter((n) => n.acknowledged_at);
  if (!acked.length) return "—";
  if (acked.length < rs.length) return `${acked.length}/${rs.length} acked`;
  const last = Math.max(...acked.map((n) => Date.parse(n.acknowledged_at)));
  const first = Math.min(...rs.map((n) => Date.parse(n.created_at)));
  const s = (last - first) / 1000;
  return s < 60 ? `${s.toFixed(0)}s` : `${(s / 60).toFixed(1)}m`;
}
// True when the default view is full, i.e. older entries probably exist beyond the limit.
const canLoadMore = computed(() => !searchLogs.value && new Set(shownLogs.value.map(batchKey)).size > logLimit.value);
const loadingMore = ref(false);
// The server has entries older than the ones loaded.
const hasOlder = computed(() => new Set(logs.value.map(batchKey)).size > logLimit.value);
// Conversations (default) or the table. Kept on this computer.
const VIEW_KEY = "oas-audit-view";
const auditView = ref<"chats" | "table">(localStorage.getItem(VIEW_KEY) === "table" ? "table" : "chats");
watch(auditView, (value) => localStorage.setItem(VIEW_KEY, value));
async function loadMoreLogs() {
  loadingMore.value = true;
  logLimit.value += LOG_STEP;
  try { await loadLogs(); } finally { loadingMore.value = false; }
}
const auditRows = computed<AuditRow[]>(() => {
  const by = new Map<string, any[]>();
  for (const n of shownLogs.value) {
    const k = n.batch_id ?? n.id;
    (by.get(k) ?? by.set(k, []).get(k)!).push(n);
  }
  const entries = [...by.entries()];
  // Default view: the newest logLimit entries. Searches show every match.
  const shown = searchLogs.value ? entries : entries.slice(0, logLimit.value);
  return shown.map(([key, rs]) => {
    const head = rs[0];
    const group = head.group_id ? groups.value.find((g) => g.id === head.group_id) : undefined;
    const count = rs.length;
    let to: string, toSub: string | null = null;
    if (group) { to = `→ ${group.name}`; toSub = `${count} ${count === 1 ? "person" : "people"}`; }
    else if (count > 1) { to = `→ ${count} people`; }
    else to = `→ ${head.recipient?.full_name ?? ""}`;
    return {
      key,
      created_at: rs.reduce((min, n) => (Date.parse(n.created_at) < Date.parse(min) ? n.created_at : min), head.created_at),
      sender: head.sender,
      to,
      toSub,
      message: head.message,
      receipt: aggregateReceipt(rs.map((n) => n.status)) as Receipt,
      latency: latencyOf(rs),
      group: group ? { name: group.name, members: group.members.filter((id) => id !== head.sender_id) } : null,
      rows: rs,
    };
  });
});

// Audit log pagination: a new search starts on page 1; live reloads keep the page but clamp it.
const PAGE_SIZE = 20;
const page = ref(0);
const pageCount = computed(() => Math.max(1, Math.ceil(auditRows.value.length / PAGE_SIZE)));
const pagedLogs = computed(() => auditRows.value.slice(page.value * PAGE_SIZE, (page.value + 1) * PAGE_SIZE));
watch(pageCount, (c) => { if (page.value > c - 1) page.value = c - 1; });

// Users pagination: same rules as the audit log, with its own page so the two tabs don't share one.
const usersPage = ref(0);
const usersPageCount = computed(() => Math.max(1, Math.ceil(shownUsers.value.length / PAGE_SIZE)));
const pagedUsers = computed(() => shownUsers.value.slice(usersPage.value * PAGE_SIZE, (usersPage.value + 1) * PAGE_SIZE));
watch([userQuery, statusFilter], () => { usersPage.value = 0; });
watch(usersPageCount, (c) => { if (usersPage.value > c - 1) usersPage.value = c - 1; });

const nav = computed(() => [
  { key: "users" as const, label: "Users", icon: UserRound, count: users.value.length },
  { key: "groups" as const, label: "Groups", icon: UsersRound, count: groups.value.length },
  // Developers only: the audit log and the Dev panel. Admins never fetch notifications of other people.
  ...(props.isDev ? [
    { key: "audit" as const, label: "Audit log", icon: ScrollText, count: null },
    { key: "dev" as const, label: "Dev", icon: Code, count: null },
  ] : []),
]);

// The side menu shows only its icons until it is opened. Kept on this computer, outside the data cache.
const MENU_KEY = "oas-menu";
const collapsed = ref(localStorage.getItem(MENU_KEY) !== "open");
watch(collapsed, (value) => localStorage.setItem(MENU_KEY, value ? "collapsed" : "open"));

// Runs on first show and on every return to the tab (KeepAlive). Existing rows stay until new data arrives.
// Re-capturing the member order happens here, not in load(), so toggling a member never reshuffles the list.
// Refresh button: reload users, groups and the audit log while this tab is shown.
let offRefresh: (() => void) | null = null;
onActivated(async () => {
  active = true;
  offRefresh = onRefresh(load);
  // Switching tabs refetches only if something changed while away, or the cached lists have aged.
  if (missed || !(users.value.length && isFresh("admin:people", ADMIN_TTL))) {
    missed = false;
    await quietLoad();
  }
  snapshotMemberOrder();
});
onDeactivated(() => {
  active = false;
  offRefresh?.();
  // The member panel is teleported outside this view, so it has to be closed by hand.
  auditInfoKey.value = null;
});
watch(selectedGroupId, snapshotMemberOrder);

// Live updates: any change to people, groups or memberships refetches the lists while this tab is
// visible (changes seen while away are picked up on return). The frozen member order is left alone.
let active = false;
let missed = false;
const ADMIN_TTL = 10 * MINUTES;
// Egress: a burst of changes becomes one fetch. The timer is not restarted by later events, so a
// steady stream of them cannot postpone the refresh forever.
const BATCH_MS = 5_000;
let pending: ReturnType<typeof setTimeout> | undefined;
function refresh() {
  if (!active) { missed = true; return; }
  pending ??= setTimeout(() => { pending = undefined; quietLoad(); }, BATCH_MS);
}
// Egress: a shout used to make every admin refetch the whole audit log. The pushed row is merged
// into the list instead (names come from the people already loaded).
function mergeLog(n: any) {
  if (!n || !("id" in n) || !logs.value.length) return;
  const name = (id: string) => ({ full_name: users.value.find((u) => u.id === id)?.full_name ?? "Someone" });
  const row = { ...n, sender: name(n.sender_id), recipient: name(n.recipient_id) };
  const i = logs.value.findIndex((x) => x.id === n.id);
  if (i >= 0) logs.value[i] = { ...logs.value[i], ...row };
  // Only shouts newer than the list: an old one changing status must not jump to the top.
  else if (Date.parse(n.created_at) >= Date.parse(logs.value[0].created_at)) {
    logs.value = [row, ...logs.value].slice(0, logLimit.value * 3); // keeps the cache bounded
  }
}
// Profile changes (e.g. an app reporting its version on launch) only need the people list, not the log.
let pendingPeople: ReturnType<typeof setTimeout> | undefined;
function refreshPeople() {
  if (!active) { missed = true; return; }
  pendingPeople ??= setTimeout(() => {
    pendingPeople = undefined;
    load(false).catch((e) => console.error("Load failed", e));
  }, BATCH_MS);
}
const channel = supabase
  .channel("admin-live")
  .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, refreshPeople)
  .on("postgres_changes", { event: "*", schema: "public", table: "groups" }, refresh)
  .on("postgres_changes", { event: "*", schema: "public", table: "group_members" }, refresh);
// Only developers listen to every shout (for the live audit log); the database now refuses admins anyway.
if (props.isDev) channel.on("postgres_changes", { event: "*", schema: "public", table: "notifications" }, (p) => mergeLog(p.new));

// Safety net for dropped realtime events and for returning to the window.
let offActive: (() => void) | undefined;
onMounted(() => {
  listen(channel);
  // Egress: no polling timer. Returning to the app refetches only when the cached lists are older than ADMIN_TTL;
  // live edits (people, groups, memberships) arrive through Realtime and always reload.
  offActive = onActive(() => { if (!(users.value.length && isFresh("admin:people", ADMIN_TTL))) refresh(); });
});
onUnmounted(() => {
  offRefresh?.();
  offActive?.();
  clearTimeout(pending);
  clearTimeout(pendingPeople);
  supabase.removeChannel(channel);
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

    <!-- Right content: one card per section, its toolbar on top -->
    <section class="flex min-w-0 flex-1 flex-col bg-surface-muted">
      <!-- The developer console fills the whole area; the other sections sit on cards. -->
      <div class="flex min-h-0 flex-1 flex-col overflow-hidden" :class="section === 'dev' ? '' : 'gap-3 p-4'">
        <p v-if="err" role="alert" class="flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:text-red-400">
          <span class="min-w-0 flex-1">{{ err }}</span>
          <button type="button" class="shrink-0 font-medium hover:underline" @click="err = ''">Dismiss</button>
        </p>

        <!-- Users -->
        <template v-if="section === 'users'">
          <div class="view-in flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface">
          <div class="flex shrink-0 items-center gap-2 border-b border-line p-2">
            <SearchBox v-model="userQuery" placeholder="Search people" class="w-[271px]" />
            <div class="flex shrink-0 gap-1" role="group" aria-label="Status">
              <button v-for="o in statusOptions" :key="o.key" type="button" :aria-pressed="statusFilter === o.key"
                class="rounded-full px-2.5 py-1 text-sm font-medium"
                :class="statusFilter === o.key ? 'bg-emerald-100 text-emerald-800 dark:text-emerald-400' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'"
                @click="statusFilter = o.key">{{ o.label }}</button>
            </div>
            <span class="ml-auto shrink-0 pr-1 text-xs tabular-nums text-ink-muted">
              {{ shownUsers.length === users.length ? count(users.length, "person", "people") : `${shownUsers.length} of ${users.length}` }}
            </span>
          </div>
          <ScrollHint :card="false">
            <table class="w-full table-fixed text-sm">
              <thead class="sticky top-0 z-10 bg-surface">
                <tr class="border-b border-line text-left text-xs uppercase tracking-wide text-ink-muted">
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
                        <span class="block truncate px-px text-xs text-ink-muted">{{ u.email }}</span>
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
                    <div class="group/role relative">
                      <!-- Developer role is managed only in the Supabase dashboard: shown read-only here.
                           Your own role is read-only too, so an admin cannot lock themselves out. -->
                      <select :value="u.role" :disabled="!!roleLock(u)" :title="roleLock(u) || 'Change role'" aria-label="Role"
                        class="h-control w-full appearance-none rounded-md border border-transparent bg-transparent pl-2 pr-7 text-sm enabled:cursor-pointer enabled:hover:border-line enabled:hover:bg-surface focus:border-emerald-500 focus:bg-surface focus:outline-none disabled:text-ink-muted"
                        @change="updateUser(u, { role: ($event.target as HTMLSelectElement).value as Role })">
                        <option v-if="u.role === 'developer'" value="developer">dev</option>
                        <option value="admin">admin</option><option value="sender">sender</option><option value="receiver">receiver</option>
                      </select>
                      <ChevronDown v-if="!roleLock(u)" class="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted opacity-0 group-focus-within/role:opacity-100 group-hover/role:opacity-100" />
                    </div>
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
          </div>
        </template>

        <!-- Groups -->
        <template v-if="section === 'groups'">
          <div class="view-in flex min-h-0 flex-1 overflow-hidden rounded-xl border border-line bg-surface">
            <!-- Pick a group (same rows as the chat list); create new ones at the bottom -->
            <div class="flex w-[290px] shrink-0 flex-col border-r border-line">
              <div class="shrink-0 border-b border-line p-2">
                <SearchBox v-model="groupQuery" placeholder="Search groups" class="w-full" />
              </div>
              <div class="min-h-0 flex-1 overflow-auto">
                <button v-for="g in shownGroups" :key="g.id" type="button" :aria-current="g.id === selectedGroupId || undefined"
                  class="flex w-full items-center gap-2 border-b border-line-soft px-2.5 py-2 text-left"
                  :class="g.id === selectedGroupId ? 'bg-slate-100' : 'hover:bg-surface-muted'"
                  @click="selectedGroupId = g.id">
                  <GroupAvatar :group="g" size-class="h-8 w-8" />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-sm font-medium text-slate-900" :title="g.name">{{ g.name }}</span>
                    <span class="block text-xs text-ink-muted">{{ count(g.members.length, "member", "members") }}</span>
                  </span>
                </button>
                <template v-if="!shownGroups.length">
                  <LoadingRows v-if="peopleLoading" :rows="3" />
                  <EmptyState v-else :icon="groups.length ? SearchX : UsersRound" :title="groups.length ? 'No group matches' : 'No groups yet'"
                    :hint="groups.length ? undefined : 'Type a name below to create one.'" />
                </template>
              </div>
              <form class="flex shrink-0 gap-1.5 border-t border-line p-2" @submit.prevent="addGroup">
                <input v-model="newGroup" placeholder="New group name" :maxlength="GROUP_NAME_MAX" aria-label="New group name"
                  class="h-control min-w-0 flex-1 rounded-md border border-line bg-surface px-2.5 text-sm placeholder:text-ink-faint focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                <button :disabled="!newGroup.trim()" title="Create group" aria-label="Create group"
                  class="flex h-control w-8 shrink-0 items-center justify-center rounded-md bg-emerald-600 text-white shadow-sm hover:bg-emerald-700 disabled:opacity-40">
                  <Plus class="h-4 w-4" />
                </button>
              </form>
            </div>

            <!-- Manage the selected group's members -->
            <div v-if="selectedGroup" class="flex min-w-0 flex-1 flex-col">
              <div class="flex shrink-0 items-center gap-3 border-b border-line p-2">
                <SearchBox v-model="memberQuery" placeholder="Search people" class="w-[271px]" />
                <!-- The member count is under the name in the list on the left. -->
                <h3 class="ml-auto min-w-0 truncate text-right text-base font-semibold text-ink" :title="selectedGroup.name">{{ selectedGroup.name }}</h3>
                <label v-if="groupPeople.length" class="flex shrink-0 cursor-pointer items-center gap-1.5 pr-2 text-sm text-slate-600">
                  <input type="checkbox" class="h-4 w-4 accent-emerald-600" :checked="allShownSelected" @change="toggleAllShown" />
                  All
                </label>
              </div>
              <div class="min-h-0 flex-1 overflow-auto">
                <label v-for="u in groupPeople" :key="u.id"
                  class="flex cursor-pointer items-center gap-3 border-b border-line-soft px-4 py-1.5 last:border-0 hover:bg-surface-muted">
                  <UserAvatar :user="u" size-class="h-8 w-8" />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-sm font-medium text-slate-900">{{ u.full_name }}</span>
                    <span class="block truncate text-xs text-ink-muted">{{ u.department || u.email }}</span>
                  </span>
                  <input type="checkbox" class="h-4 w-4 shrink-0 accent-emerald-600"
                    :checked="selectedGroup.members.includes(u.id)"
                    @change="toggleMember(selectedGroup.id, u.id, selectedGroup.members.includes(u.id))" />
                </label>
                <EmptyState v-if="!groupPeople.length" :icon="SearchX" title="No people found" />
              </div>
            </div>
            <div v-else class="flex flex-1 items-center justify-center">
              <EmptyState :icon="UsersRound" :title="groups.length ? 'Select a group' : 'No groups yet'"
                :hint="groups.length ? undefined : 'Create a group to add people to it.'" />
            </div>
          </div>
        </template>

        <!-- Dev (developers only) -->
        <template v-if="section === 'dev' && isDev">
          <DevPanel class="view-in" :header-message="headerMessage" :theme-key="themeKey" :users="users" :me-id="meId"
            @header-saved="emit('headerSaved', $event)" @theme-saved="emit('themeSaved', $event)" />
        </template>

        <!-- Audit log -->
        <template v-if="section === 'audit' && isDev">
          <div class="view-in flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface">
          <form class="flex shrink-0 items-center gap-2 border-b border-line p-2" @submit.prevent="runSearch">
            <SearchBox v-model="auditQuery" placeholder="Search messages or names" action="Search" :busy="searching" class="w-[271px]" />
            <span class="ml-auto shrink-0 pr-1 text-xs tabular-nums text-ink-muted">
              {{ searchedTerm ? count(auditRows.length, "match", "matches") : `Newest ${auditRows.length}` }}
            </span>
            <div role="group" aria-label="View" class="flex shrink-0 gap-1 rounded-lg bg-slate-100 p-0.5">
              <button v-for="v in (['chats', 'table'] as const)" :key="v" type="button" :aria-pressed="auditView === v"
                class="rounded-md px-2.5 py-1 text-sm font-medium capitalize"
                :class="auditView === v ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted hover:text-ink'"
                @click="auditView = v; auditInfoKey = null">{{ v }}</button>
            </div>
          </form>
          <AuditChats v-if="auditView === 'chats'" :loading="logsLoading" :rows="logs" :matches="searchLogs" :users="users" :groups="groups"
            :has-older="hasOlder" :can-load-more="canLoadMore" :loading-more="loadingMore" :searching="searching" @load-more="loadMoreLogs" />
          <ScrollHint v-if="auditView === 'table'" :card="false">
            <table class="w-full table-fixed text-sm">
              <thead class="sticky top-0 z-10 bg-surface">
                <tr class="border-b border-line text-left text-xs uppercase tracking-wide text-ink-muted">
                  <th class="w-[13%] px-3 py-2 font-medium">Time</th>
                  <th class="w-[23%] px-2 py-2 font-medium">From / To</th>
                  <th class="w-[37%] px-2 py-2 font-medium">Message</th>
                  <th class="w-[15%] px-2 py-2 font-medium">Status</th>
                  <th class="w-[12%] px-2 py-2 font-medium">Latency</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="n in pagedLogs" :key="n.key" class="border-b border-line-soft last:border-0 hover:bg-surface-muted">
                  <td class="px-3 py-1 text-xs text-ink-muted">
                    <span class="block truncate">{{ auditTime(n.created_at).top }}</span>
                    <span v-if="auditTime(n.created_at).bottom" class="block truncate">{{ auditTime(n.created_at).bottom }}</span>
                  </td>
                  <td class="px-2 py-1">
                    <span class="block truncate font-medium text-slate-900" :title="n.sender?.full_name">{{ n.sender?.full_name }}</span>
                    <span class="block truncate text-ink-muted" :title="n.toSub ? `${n.to} (${n.toSub})` : n.to">{{ n.to }}<span v-if="n.toSub" class="text-ink-faint"> · {{ n.toSub }}</span></span>
                  </td>
                  <td class="truncate px-2 py-1 text-slate-700" :title="n.message">
                    <MessageContent :text="n.message" text-class="truncate text-sm" img-class="max-h-8 max-w-full rounded" :max-h="32" />
                  </td>
                  <td class="px-2 py-1">
                    <span class="flex items-center gap-1.5 text-xs" :class="n.receipt === 'seen' ? 'text-sky-700 dark:text-sky-400' : 'text-ink-muted'">
                      <ReceiptIcon :receipt="n.receipt" />
                      {{ receiptLabel[n.receipt] }}
                    </span>
                  </td>
                  <td class="truncate px-2 py-1 text-ink-muted">
                    <button v-if="n.group" type="button" class="rounded-md border border-line bg-surface px-2 text-xs text-slate-600 hover:bg-slate-100"
                      title="Show each member's latency" @click="auditInfoKey = n.key">Show</button>
                    <template v-else>{{ n.latency }}</template>
                  </td>
                </tr>
              </tbody>
            </table>
            <template v-if="!auditRows.length">
              <LoadingRows v-if="logsLoading || searching" />
              <EmptyState v-else :icon="searchLogs ? SearchX : ScrollText" :title="searchLogs ? 'No shouts match' : 'No shouts found'" />
            </template>
            <p v-else-if="searchCapped" class="border-t border-line-soft px-4 py-2 text-center text-xs text-ink-muted">
              Showing the newest matches only. Narrow the search to see older ones.
            </p>
          </ScrollHint>
          <!-- Teleported to the app's main area so the panel spans the full height below the top bar, not just this card. -->
          <Teleport to="#app-main">
            <Transition name="side-panel">
              <AuditInfo v-if="auditInfoRow?.group" :message="auditInfoRow.message" :sent-at="auditInfoRow.created_at"
                :rows="auditInfoRow.rows" :members="auditInfoRow.group.members" :people="users" :group-name="auditInfoRow.group.name"
                @close="auditInfoKey = null" />
            </Transition>
          </Teleport>
          <!-- Always there while there are entries, so "Load more" doesn't have to be hunted for. -->
          <div v-if="auditView === 'table' && auditRows.length" class="flex shrink-0 items-center gap-2 border-t border-line px-3 py-1.5 text-xs text-ink-muted">
            <span class="tabular-nums">{{ page * PAGE_SIZE + 1 }}–{{ Math.min((page + 1) * PAGE_SIZE, auditRows.length) }} of {{ auditRows.length }}</span>
            <div class="mx-auto flex items-center gap-1">
              <button :disabled="page === 0" title="Previous page" aria-label="Previous page" @click="page--"
                class="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-slate-600 hover:bg-slate-100 disabled:opacity-40">
                <ChevronLeft class="h-4 w-4" />
              </button>
              <span class="px-2 tabular-nums">Page {{ page + 1 }} of {{ pageCount }}</span>
              <button :disabled="page >= pageCount - 1" title="Next page" aria-label="Next page" @click="page++"
                class="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-slate-600 hover:bg-slate-100 disabled:opacity-40">
                <ChevronRight class="h-4 w-4" />
              </button>
            </div>
            <AppButton variant="secondary" size="sm" :disabled="!canLoadMore || loadingMore"
              :title="canLoadMore ? '' : 'Nothing older to load'" class="disabled:opacity-40" @click="loadMoreLogs">
              {{ loadingMore ? "Loading…" : "Load " + LOG_STEP + " more" }}
            </AppButton>
          </div>
          </div>
        </template>
      </div>
    </section>
    <AppToast :toast="toast" />
  </div>
</template>

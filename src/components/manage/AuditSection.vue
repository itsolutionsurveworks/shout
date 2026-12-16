<script setup lang="ts">
// The Audit log section of Manage. The log itself is kept current by lib/auditLog.ts; this is the looking at
// it: the view, the search and the page. Kept alive (AdminView), so those are still there on return.
import { computed, onActivated, onDeactivated, ref, watch } from "vue";
import { ChevronLeft, ChevronRight, ScrollText, SearchX } from "lucide-vue-next";
import EmptyState from "../ui/EmptyState.vue";
import LoadingRows from "../ui/LoadingRows.vue";
import PageToolbar from "../ui/PageToolbar.vue";
import AppButton from "../ui/AppButton.vue";
import ScrollHint from "../ScrollHint.vue";
import ReceiptIcon from "../ReceiptIcon.vue";
import AuditInfo from "../AuditInfo.vue";
import MessageContent from "../MessageContent.vue";
import AuditChats from "../audit/AuditChats.vue";
import type { LogRow } from "../audit/conversations";
import { batchKey, dropSearch, loadLogs, logError, logLimit, logs, logsLoading, LOG_STEP, searchLog, showAuditLog } from "../../lib/auditLog";
import { people as users, groups } from "../../lib/directory";
import { cardPerson, outsiders, supportCards } from "../../lib/outside";
import { onRefresh } from "../../lib/refresh";
import { useEscape } from "../../lib/dismiss";
import { shortDate } from "../../lib/thread";
import { aggregateReceipt, receiptLabel, type Receipt } from "../../lib/receipts";

const props = defineProps<{ isDev: boolean }>();

const searchLogs = ref<LogRow[] | null>(null);
const shownLogs = computed(() => searchLogs.value ?? logs.value);
// For names in the audit log: conversations with someone outside this organization (support, or an old
// colleague who has moved) are not in the people list.
const named = computed(() => {
  const own = new Set(users.value.map((u) => u.id));
  const others = props.isDev ? outsiders.value : supportCards.value.map(cardPerson);
  return [...users.value, ...others.filter((u) => !own.has(u.id))];
});
const auditQuery = ref("");
// The audit search that is on screen: it changes only when Search is pressed (or the box is cleared).
const searchedTerm = ref("");
const searching = ref(false);
const searchCapped = ref(false);
const searchError = ref("");
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

async function search() {
  searching.value = true;
  searchError.value = "";
  try {
    const found = await searchLog(searchedTerm.value);
    if (!found) return; // a newer search has started
    searchLogs.value = found.rows;
    searchCapped.value = found.capped;
  } catch (e) {
    searchError.value = (e as Error).message;
  }
  searching.value = false;
}
// Egress: a search runs on Enter or the Search button, not on every keystroke. Clearing the box goes back
// to the newest entries, which stayed up to date underneath, so nothing is fetched.
function runSearch() {
  const term = auditQuery.value.trim();
  if (!term) return;
  searchedTerm.value = term;
  page.value = 0;
  void search();
}
watch(auditQuery, (v) => {
  if (v.trim()) return;
  dropSearch(); // one still in flight
  searchedTerm.value = searchError.value = "";
  searchLogs.value = null;
  searchCapped.value = searching.value = false;
  page.value = 0;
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
    const k = batchKey(n);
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

let offRefresh: (() => void) | null = null;
onActivated(() => {
  offRefresh = onRefresh(() => (searchedTerm.value ? search() : loadLogs()));
  showAuditLog(true);
});
onDeactivated(() => {
  offRefresh?.();
  showAuditLog(false);
  // The member panel is teleported outside this view, so it has to be closed by hand.
  auditInfoKey.value = null;
});
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
    <p v-if="logError || searchError" role="alert" class="shrink-0 bg-red-50 px-3 py-2 text-sm text-red-600 dark:text-red-400">{{ searchError || logError }}</p>
    <PageToolbar v-model="auditQuery" placeholder="Search messages or names" action="Search" :busy="searching" @search="runSearch">
      <template #end>
      <span v-if="searchedTerm || auditRows.length" class="pr-1 text-xs tabular-nums text-ink-muted">
        {{ searchedTerm ? count(auditRows.length, "match", "matches") : `Newest ${auditRows.length}` }}
      </span>
      <div role="group" aria-label="View" class="flex shrink-0 gap-1 rounded-lg bg-slate-100 p-0.5">
        <button v-for="v in (['chats', 'table'] as const)" :key="v" type="button" :aria-pressed="auditView === v"
          class="rounded-md px-2.5 py-1 text-sm font-medium capitalize"
          :class="auditView === v ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted hover:text-ink'"
          @click="auditView = v; auditInfoKey = null">{{ v }}</button>
      </div>
      </template>
    </PageToolbar>
    <AuditChats v-if="auditView === 'chats'" :loading="logsLoading" :rows="logs" :matches="searchLogs" :users="named" :groups="groups"
      :has-older="hasOlder" :can-load-more="canLoadMore" :loading-more="loadingMore" :searching="searching" @load-more="loadMoreLogs" />
    <ScrollHint v-if="auditView === 'table'">
      <table class="w-full table-fixed text-sm">
        <thead class="sticky top-0 z-10 bg-surface">
          <tr class="text-left text-xs uppercase tracking-wide text-ink-muted">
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
        <EmptyState v-else :icon="searchLogs ? SearchX : ScrollText" large :title="searchLogs ? 'No shouts match' : 'No shouts yet'"
          :hint="searchLogs ? 'Try another word or name.' : 'Every shout sent here is listed, with who saw it and when.'" />
      </template>
      <p v-else-if="searchCapped" class="border-t border-line-soft px-4 py-2 text-center text-xs text-ink-muted">
        Showing the newest matches only. Narrow the search to see older ones.
      </p>
    </ScrollHint>
    <!-- Teleported to the app's main area so the panel spans the full height below the top bar, not just this section. -->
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

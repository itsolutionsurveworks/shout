// The audit log of my own organization, for creators and developers: the newest shouts, kept current while
// signed in, whichever screen is showing. A search and its results belong to the screen that asked.
import { ref } from "vue";
import { LOG_COLUMNS, type LogRow } from "../components/audit/conversations";
import { cached, isFresh, markFetched, MINUTES } from "./cache";
import { groups, people } from "./directory";
import { live } from "./live";
import { outsiders, supportCards } from "./outside";
import { supabase } from "./supabase";

// Entries are audit lines, one per send. Rows are fetched in pages until there are enough of them: a group
// shout is one row per recipient. Egress: 100 entries per step, in pages of 100 rows; a search stops at 300.
export const LOG_STEP = 100;
const ROW_PAGE = 100;
const MAX_SEARCH_ROWS = 300;
const TTL = 10 * MINUTES;
const KEY = "admin:logs";

export const logs = cached<LogRow[]>(KEY, []);
export const logLimit = ref(LOG_STEP); // "Load more" raises it
export const logsLoading = ref(false); // the first read, with nothing to show yet
export const logError = ref("");
export const batchKey = (n: { id: string; batch_id: string | null }) => n.batch_id ?? n.id;

const everRead = () => isFresh(KEY, Infinity);
let shown = false;   // the audit log is on screen
let outdated = true; // something may have been missed: read again when next shown
let request = 0;

async function readRows(filter: string | null, enough: (rows: LogRow[]) => boolean, wanted: () => boolean) {
  const rows: LogRow[] = [];
  for (let from = 0; ; from += ROW_PAGE) {
    let req = supabase.from("notifications").select(LOG_COLUMNS)
      .order("created_at", { ascending: false }).order("id").range(from, from + ROW_PAGE - 1);
    if (filter) req = req.or(filter);
    const { data, error } = await req;
    if (!wanted()) return null;
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as unknown as LogRow[]));
    if ((data ?? []).length < ROW_PAGE || enough(rows)) return rows;
  }
}

export async function loadLogs() {
  const mine = ++request;
  outdated = false;
  logError.value = "";
  logsLoading.value = !logs.value.length && !everRead();
  try {
    // One entry more than shown, so the last is complete and it is known that there are older ones.
    const rows = await readRows(null, (r) => new Set(r.map(batchKey)).size > logLimit.value, () => mine === request);
    if (!rows) return;
    logs.value = rows;
    markFetched(KEY);
  } catch (e) {
    if (mine !== request) return;
    outdated = true;
    logError.value = (e as Error).message;
  }
  logsLoading.value = false;
}

// Every message, plus the names of people and groups. Null when a newer search has been asked for.
let searches = 0;
export async function searchLog(term: string): Promise<{ rows: LogRow[]; capped: boolean } | null> {
  const mine = ++searches;
  const lower = term.toLowerCase();
  // Values inside an or() filter are quoted; escape backslashes and quotes.
  const esc = term.replace(/[\\"]/g, "\\$&");
  const who = people.value.filter((u) => u.full_name.toLowerCase().includes(lower)).map((u) => u.id);
  const grps = groups.value.filter((g) => g.name.toLowerCase().includes(lower)).map((g) => g.id);
  const clauses = [`message.ilike."*${esc}*"`];
  if (who.length) clauses.push(`sender_id.in.(${who.join(",")})`, `recipient_id.in.(${who.join(",")})`);
  if (grps.length) clauses.push(`group_id.in.(${grps.join(",")})`);
  const rows = await readRows(clauses.join(","), (r) => r.length >= MAX_SEARCH_ROWS, () => mine === searches);
  return rows && { rows, capped: rows.length >= MAX_SEARCH_ROWS };
}
export const dropSearch = () => { searches++; };

// Changes to a shout, for whoever holds older rows of their own (components/audit/AuditChats.vue).
const listeners = new Set<(row: LogRow) => void>();
export function onLogChange(fn: (row: LogRow) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

// Egress: the pushed row is merged in, instead of reading the whole log again.
function merge(n: any) {
  if (!n || !("id" in n) || !everRead()) return;
  const name = (id: string) => ({
    full_name: (people.value.find((u) => u.id === id) ?? outsiders.value.find((u) => u.id === id) ?? supportCards.value.find((c) => c.id === id))?.full_name ?? "Someone",
  });
  const row: LogRow = { ...n, sender: name(n.sender_id), recipient: name(n.recipient_id) };
  const i = logs.value.findIndex((x) => x.id === row.id);
  if (i >= 0) logs.value[i] = { ...logs.value[i], ...row };
  // Only shouts newer than the list: an old one changing status must not jump to the top.
  else if (!logs.value.length || Date.parse(row.created_at) >= Date.parse(logs.value[0].created_at)) {
    logs.value = [row, ...logs.value].slice(0, logLimit.value * 3); // keeps the cache bounded
  }
  for (const fn of listeners) fn(row);
}

// Started by the Manage page for those who may read the log (the database refuses everyone else).
let stop: (() => void) | null = null;
export function startAuditLog() {
  stop ??= live("audit",
    (ch) => ch.on("postgres_changes", { event: "*", schema: "public", table: "notifications" }, (p) => merge(p.new)),
    () => { // whatever was sent while we were not listening
      if (isFresh(KEY, 5_000)) return;
      outdated = true;
      if (shown) void loadLogs();
    });
}

// The screen says when it is showing: it is read then, if it may be behind.
export function showAuditLog(on: boolean) {
  shown = on;
  if (on && (outdated || !isFresh(KEY, TTL))) void loadLogs();
}

// Signing out, or no longer allowed to read it.
export function forgetAuditLog() {
  stop?.();
  stop = null;
  request++;
  searches++;
  shown = false;
  outdated = true;
  logs.value = [];
  logLimit.value = LOG_STEP;
  logsLoading.value = false;
  logError.value = "";
}

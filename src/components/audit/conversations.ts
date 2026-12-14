// The audit log arranged by conversation: one per pair of people, one per group.
import { aggregateReceipt, type Receipt } from "../../lib/receipts";
import type { NotifStatus } from "../../lib/supabase";

export const LOG_COLUMNS = "id, batch_id, group_id, sender_id, recipient_id, message, status, created_at, acknowledged_at, sender:sender_id(full_name), recipient:recipient_id(full_name)";

export interface LogRow {
  id: string;
  batch_id: string | null;
  group_id: string | null;
  sender_id: string;
  recipient_id: string;
  message: string;
  status: NotifStatus;
  created_at: string;
  acknowledged_at: string | null;
  sender?: { full_name: string } | null;
  recipient?: { full_name: string } | null;
}

/** One send. A group shout is several rows. */
export interface Entry {
  key: string;
  created_at: string;
  senderId: string;
  message: string;
  rows: LogRow[];
  receipt: Receipt;
}

export interface Conversation {
  key: string;
  // many: one send to several people outside a group.
  kind: "pair" | "group" | "many";
  // pair: the two people, whoever sent the latest message first (and on the left). group: the group. many: the sender.
  ids: string[];
  names: string[];
  entries: Entry[]; // oldest first
  last: Entry;
}

export function conversationKey(rows: LogRow[]): string {
  const head = rows[0];
  if (head.group_id) return `g:${head.group_id}`;
  if (rows.length > 1) return `m:${head.sender_id}`;
  return `p:${[head.sender_id, head.recipient_id].sort().join("+")}`;
}

export function buildConversations(rows: LogRow[], personName: (id: string) => string | undefined, groupName: (id: string) => string | undefined): Conversation[] {
  const sends = new Map<string, LogRow[]>();
  for (const row of rows) {
    const key = row.batch_id ?? row.id;
    (sends.get(key) ?? sends.set(key, []).get(key)!).push(row);
  }
  const found = new Map<string, Conversation>();
  for (const [key, group] of sends) {
    const head = group[0];
    const entry: Entry = {
      key,
      created_at: head.created_at,
      senderId: head.sender_id,
      message: head.message,
      rows: group,
      receipt: aggregateReceipt(group.map((r) => r.status)) as Receipt,
    };
    const conversation = conversationKey(group);
    let c = found.get(conversation);
    if (!c) {
      const name = (id: string) => personName(id)
        ?? (id === head.sender_id ? head.sender?.full_name : head.recipient?.full_name) ?? "Someone";
      const kind = head.group_id ? "group" : group.length > 1 ? "many" : "pair";
      const ids = kind === "group" ? [head.group_id!] : kind === "many" ? [head.sender_id]
        : [head.sender_id, head.recipient_id];
      const names = kind === "group" ? [groupName(head.group_id!) ?? "Deleted group"] : ids.map(name);
      found.set(conversation, (c = { key: conversation, kind, ids, names, entries: [], last: entry }));
    }
    c.entries.push(entry);
  }
  const at = (e: Entry) => Date.parse(e.created_at);
  for (const c of found.values()) {
    c.entries.sort((a, b) => at(a) - at(b));
    c.last = c.entries[c.entries.length - 1];
    if (c.kind === "pair" && c.ids[0] !== c.last.senderId) { c.ids.reverse(); c.names.reverse(); }
  }
  return [...found.values()].sort((a, b) => at(b.last) - at(a.last));
}

/** How long until it was acknowledged, for one recipient. */
export function took(row: LogRow): string {
  const s = (Date.parse(row.acknowledged_at!) - Date.parse(row.created_at)) / 1000;
  if (s < 60) return `${s.toFixed(0)}s`;
  if (s < 3600) return `${(s / 60).toFixed(1)}m`;
  return `${(s / 3600).toFixed(1)}h`;
}

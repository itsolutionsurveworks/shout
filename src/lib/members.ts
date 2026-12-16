// Turning a list of names into accounts: reading the list (Excel, CSV, pasted text), suggesting usernames,
// calling the manage-members function, keeping the list being added, and invite codes.
import { reactive } from "vue";
import { supabase, type Profile } from "./supabase";

export type MemberRole = "receiver" | "sender" | "admin";
export const MEMBER_ROLES: MemberRole[] = ["receiver", "sender", "admin"];

// Mirrors profiles_username_format in supabase/billing.sql and the Edge Functions' rules.
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/;

export interface ListedPerson { name: string; role?: MemberRole; department?: string }

// ---- Reading a list ----

// One name per line. Blank lines and numbering are ignored.
export function parsePasted(text: string): ListedPerson[] {
  return text.split(/\r?\n/)
    .map((l) => l.replace(/^\s*\d+[.)]\s+/, "").trim())
    .filter(Boolean)
    .map((name) => ({ name }));
}

const asRole = (v: string): MemberRole | undefined => {
  const r = v.trim().toLowerCase();
  return (MEMBER_ROLES as string[]).includes(r) ? (r as MemberRole) : undefined;
};

// Rows of a spreadsheet: column A = full name, B = role (optional), C = department (optional).
// A first row that looks like a heading ("Name", "Full name", "Employee") is skipped.
export function parseTable(rows: string[][]): ListedPerson[] {
  const body = rows.filter((r) => r.some((c) => c.trim()));
  if (body.length && /^(full\s*)?names?$|^employees?$|^staff$|^people$/i.test((body[0][0] ?? "").trim())) body.shift();
  return body
    .map((r) => ({ name: (r[0] ?? "").trim(), role: asRole(r[1] ?? ""), department: (r[2] ?? "").trim() || undefined }))
    .filter((p) => p.name);
}

// Comma, semicolon or tab separated; quoted cells may contain separators and line breaks.
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const first = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = [",", ";", "\t"].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// ---- Suggesting usernames ----

const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "v"]);
const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

// "MA. ANGELINE P. OWANO" -> first "angeline", last "owano". The first given name is used ("MA." is a prefix);
// a trailing Jr/III is ignored.
function nameParts(fullName: string): { first: string; last: string } {
  const parts = fullName.replace(/\./g, " ").split(/[\s,]+/).filter(Boolean);
  const given = parts[0]?.toUpperCase() === "MA" && parts.length > 1 ? parts[1] : parts[0] ?? "";
  const tail = parts.slice(1).filter((p) => !SUFFIXES.has(plain(p)));
  const last = parts.length > 1 ? plain(tail[tail.length - 1] ?? "") : "";
  return { first: plain(given), last: last === plain(given) ? "" : last };
}

function candidates(fullName: string): string[] {
  const { first, last } = nameParts(fullName);
  const out: string[] = [];
  if (first) out.push(first);
  if (first && last) out.push(`${first}.${last}`);
  const stem = first && last ? `${first}.${last}` : first || "user";
  for (let n = 2; n < 100; n++) out.push(`${stem}${n}`);
  // A name too short to be a username on its own ("Jo") simply drops out, leaving first.last.
  return out.filter((c) => USERNAME_RE.test(c));
}

// The first free username for each name, in list order. `taken` holds usernames already in use anywhere.
export function suggestUsernames(names: string[], taken: Set<string>): string[] {
  const used = new Set(taken);
  return names.map((name) => {
    const pick = candidates(name).find((c) => !used.has(c)) ?? `user${used.size + 1}`;
    used.add(pick);
    return pick;
  });
}

// Which of these usernames are already used by anyone (any organization, or an unpaid sign-up)?
export async function takenAmong(names: string[]): Promise<Set<string>> {
  const taken = new Set<string>();
  for (let i = 0; i < names.length; i += 200) {
    const { data } = await supabase.rpc("taken_usernames", { names: names.slice(i, i + 200) });
    for (const n of (data ?? []) as string[]) taken.add(n);
  }
  return taken;
}

// ---- Talking to the manage-members function ----

export interface NewMember { full_name: string; username: string; role: MemberRole; department?: string }
export interface CreateResult {
  index: number; full_name: string; username: string; password?: string;
  status: "created" | "taken" | "invalid" | "failed"; error?: string;
  profile?: Profile; // the new account's row, so the list can show it before the live update arrives
}

// Returns the function's answer, or a plain-words error (never throws).
export async function callMembers<T>(body: Record<string, unknown>): Promise<{ data?: T; error?: string }> {
  const { data, error } = await supabase.functions.invoke("manage-members", { body });
  if (!error) return { data: data as T };
  // A refusal (409, 403 ...) carries its reason in the response body.
  const res = (error as { context?: Response }).context;
  const reason = res ? await res.json().then((j: { error?: string }) => j.error).catch(() => undefined) : undefined;
  return { error: reason ?? "Could not reach the server. Try again." };
}

// ---- Invite codes ----
// Another way in: a code sent to the company's group chat, and each person makes their own sign-in.

export interface Joined { id: string; full_name: string; username: string; at: string }
export interface Invite {
  code: string | null; // null = none is on
  expires_at: string | null; // null = no end date
  joined: Joined[]; // who got in with a code, newest first
}

export const DOWNLOAD_URL = "https://github.com/itsolutionsurveworks/shout/releases/latest";
export const showCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
export const inviteMessage = (code: string) =>
  `Join us on Shout.\n1. Get the app: ${DOWNLOAD_URL}\n2. Open it, choose "Join with a code" and enter ${showCode(code)}`;

// ---- Handing out credentials ----

const csvCell = (c: string) => `"${c.replace(/"/g, '""')}"`;
// A file Excel opens correctly (UTF-8 with a byte-order mark, CRLF lines).
export const credentialsCsv = (rows: { full_name: string; username: string; password: string; role: string }[]) =>
  "﻿" + [["full_name", "username", "password", "role"], ...rows.map((r) => [r.full_name, r.username, r.password, r.role])]
    .map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

// Tab separated, to paste straight into Excel or Word.
export const credentialsText = (rows: { full_name: string; username: string; password: string }[]) =>
  rows.map((r) => `${r.full_name}\t${r.username}\t${r.password}`).join("\n");

// ---- The list being added ----
// Kept outside the page, so that looking at something else loses neither the names nor the passwords, which
// are shown only once. One per organization ("own", or another's id for a developer). Gone on Done and on
// sign-out.

export interface Draft { key: number; name: string; username: string; role: MemberRole; department: string; selected: boolean; error?: string }
export interface Made { full_name: string; username: string; password: string; role: string }
export interface Adding {
  open: boolean; // the Add people pages are showing, not the list of people
  way: "list" | "code"; // which of the two ways in is showing
  invite?: Invite; // the invite code, as last read
  step: 1 | 2 | 3; // add names, check them, hand out the sign-ins
  pasted: string;
  drafts: Draft[];
  made: Made[];
  saved: boolean; // the sign-ins on screen have been copied or downloaded
  busy: "" | "reading" | "creating";
  done: number; total: number; // how far creating has got
  note: string; bad: boolean;
}

const lists = new Map<string, Adding>();
export function adding(id: string): Adding {
  let list = lists.get(id);
  if (!list) {
    list = reactive<Adding>({ open: false, way: "list", step: 1, pasted: "", drafts: [], made: [], saved: false, busy: "", done: 0, total: 0, note: "", bad: false });
    lists.set(id, list);
  }
  return list;
}
export const forgetAdding = () => lists.clear();

export function tell(a: Adding, note: string, bad = false) { a.note = note; a.bad = bad; }

const MAX_LIST = 500;
let nextKey = 1;

// Puts people on the list, each with a free username. Everyone is a receiver unless the list says otherwise.
// `taken` holds the usernames already in the organization.
export async function addNames(a: Adding, list: ListedPerson[], taken: string[]) {
  const people = list.slice(0, Math.max(0, MAX_LIST - a.drafts.length));
  if (!people.length) return tell(a, list.length ? `The list is limited to ${MAX_LIST} at a time.` : "No names were found.", true);
  const names = people.map((p) => p.name);
  const known = new Set([...taken, ...a.drafts.map((d) => d.username)]);
  // Ask the database which suggestions are used by other organizations, and suggest again around them.
  const remote = new Set<string>();
  let picks: string[] = [];
  for (let attempt = 0; attempt < 6; attempt++) {
    picks = suggestUsernames(names, new Set([...known, ...remote]));
    const hits = await takenAmong(picks);
    if (!hits.size) break;
    hits.forEach((h) => remote.add(h));
  }
  a.drafts.push(...people.map((p, i): Draft => ({
    key: nextKey++, name: p.name, username: picks[i], role: p.role ?? "receiver", department: p.department ?? "", selected: false,
  })));
  if (list.length > people.length) tell(a, `Added ${people.length}. The list is limited to ${MAX_LIST} at a time.`);
}

const CHUNK = 25;
// Makes the accounts, a few at a time. A row that can't be made stays on the list with its reason, and
// nothing after it is tried.
export async function createAccounts(
  a: Adding,
  call: (body: Record<string, unknown>) => Promise<{ data?: { results: CreateResult[] }; error?: string }>,
  added: (row: Profile) => void,
) {
  a.busy = "creating";
  tell(a, "");
  a.done = 0;
  a.total = a.drafts.length;
  for (const d of a.drafts) d.error = undefined;
  while (a.drafts.length) {
    const batch = a.drafts.slice(0, CHUNK);
    const { data, error } = await call({
      action: "create",
      members: batch.map((d) => ({ full_name: d.name.trim(), username: d.username, role: d.role, department: d.department || undefined })),
    });
    if (error || !data) { tell(a, error ?? "Something went wrong.", true); break; }
    const keep: Draft[] = [];
    data.results.forEach((r, i) => {
      const d = batch[i];
      if (r.status === "created" && r.password) {
        if (r.profile) added(r.profile);
        a.made.push({ full_name: d.name.trim(), username: r.username, password: r.password, role: d.role });
        a.saved = false;
        a.done++;
      } else { d.error = r.error ?? "Could not create this account."; keep.push(d); }
    });
    a.drafts = [...keep, ...a.drafts.slice(CHUNK)];
    if (keep.length) break;
  }
  a.busy = "";
  if (a.made.length && !a.drafts.length) a.step = 3;
  else if (a.drafts.some((d) => d.error)) tell(a, "Some accounts were not created. Fix the marked rows and try again.", true);
}

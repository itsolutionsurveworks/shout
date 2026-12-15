// Turning a list of names into accounts: reading the list (Excel, CSV, pasted text), suggesting usernames,
// and calling the manage-members function. The same rules as scripts/create-users.mjs, which this replaces.
import { supabase, type Profile } from "./supabase";

export type MemberRole = "receiver" | "sender" | "admin";
export const MEMBER_ROLES: MemberRole[] = ["receiver", "sender", "admin"];

// Mirrors profiles_username_format in supabase/billing.sql and the Edge Functions' rules.
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/;

export interface ListedPerson { name: string; role?: MemberRole; department?: string }

// ---- Reading a list ----

// One name per line (the way the first accounts were made). Blank lines and numbering are ignored.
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
// a trailing Jr/III is ignored. Same rule as makeEmail in scripts/create-users.mjs.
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

// ---- Handing out credentials ----

const csvCell = (c: string) => `"${c.replace(/"/g, '""')}"`;
// A file Excel opens correctly (UTF-8 with a byte-order mark, CRLF lines), same columns as the old credentials sheet.
export const credentialsCsv = (rows: { full_name: string; username: string; password: string; role: string }[]) =>
  "﻿" + [["full_name", "username", "password", "role"], ...rows.map((r) => [r.full_name, r.username, r.password, r.role])]
    .map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

// Tab separated, to paste straight into Excel or Word.
export const credentialsText = (rows: { full_name: string; username: string; password: string }[]) =>
  rows.map((r) => `${r.full_name}\t${r.username}\t${r.password}`).join("\n");

// How a change pushed by the server (or the result of an action) is folded into the lists the app shows.
// Pure functions: no network, no Vue, so tests/directory.mjs can check them alone.
// Every function returns a new array and never changes its input.
import type { Profile } from "./supabase";

export interface DirGroup {
  id: string;
  name: string;
  avatar_url: string | null;
  created_by: string | null;
  members: string[]; // user ids
}

const byName = (a: Profile, b: Profile) => a.full_name.localeCompare(b.full_name);
const byGroupName = (a: DirGroup, b: DirGroup) => a.name.localeCompare(b.name);

// Add a person, or update the one with the same id. The same row arriving twice (our own action, then the
// server's push) is harmless.
export function upsertPerson(list: Profile[], row: Profile): Profile[] {
  const i = list.findIndex((p) => p.id === row.id);
  const next = i < 0 ? [...list, row] : list.map((p, n) => (n === i ? { ...p, ...row } : p));
  return next.sort(byName);
}

export const removePerson = (list: Profile[], id: string): Profile[] => list.filter((p) => p.id !== id);

// A pushed profile row. A person who moved to another organization (a developer did it) is dropped from
// this one's list instead of being shown. Developers see every organization, so for them nothing is dropped.
export function applyProfileChange(list: Profile[], row: Profile, orgId: string | null, seesAll: boolean): Profile[] {
  if (!seesAll && orgId && row.org_id && row.org_id !== orgId) return removePerson(list, row.id);
  return upsertPerson(list, row);
}

// Add a group, or update the one with the same id. A pushed group row has no member list: the existing one is kept.
export function upsertGroup(list: DirGroup[], row: Partial<DirGroup> & { id: string }): DirGroup[] {
  const i = list.findIndex((g) => g.id === row.id);
  const next = i < 0
    ? [...list, { name: "", avatar_url: null, created_by: null, members: [], ...row }]
    : list.map((g, n) => (n === i ? { ...g, ...row, members: row.members ?? g.members } : g));
  return next.sort(byGroupName);
}

export const removeGroup = (list: DirGroup[], id: string): DirGroup[] => list.filter((g) => g.id !== id);

export const addMember = (list: DirGroup[], groupId: string, userId: string): DirGroup[] =>
  list.map((g) => (g.id === groupId && !g.members.includes(userId) ? { ...g, members: [...g.members, userId] } : g));

export const removeMember = (list: DirGroup[], groupId: string, userId: string): DirGroup[] =>
  list.map((g) => (g.id === groupId && g.members.includes(userId) ? { ...g, members: g.members.filter((m) => m !== userId) } : g));

// A person removed from the organization also leaves every group.
export const removePersonFromGroups = (list: DirGroup[], userId: string): DirGroup[] =>
  list.map((g) => (g.members.includes(userId) ? { ...g, members: g.members.filter((m) => m !== userId) } : g));

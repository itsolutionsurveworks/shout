import type { Organization, Plan } from "./supabase";

// Longest message a user can compose: typed messages and replies.
export const SHOUT_MAX = 250;
// Quick shouts are one-tap buttons, so they stay short.
export const QUICK_MAX = 100;

// Messages containing a link may be longer, up to the database limit (500), so URLs can be pasted whole.
export const LINK_MAX = 500;
const LINK_RE = /(https?:\/\/|www\.)\S/i;
export const maxFor = (text: string) => (LINK_RE.test(text) ? LINK_MAX : SHOUT_MAX);
// Cut text to its limit (used instead of an input maxlength, which would also truncate pasted links).
export const clampShout = (text: string) => text.slice(0, maxFor(text));

// What an organization's plan allows. The server enforces seats, groups and lapsed plans; this only
// lets the app say so up front. With no plan loaded (e.g. before organizations.sql is applied)
// nothing is limited here.
export interface Allowance { seats: number | null; groups: number | null; uploadMb: number; shoutingBlocked: boolean }
export function allowance(plan: Plan | null | undefined, org: Organization | null | undefined): Allowance {
  const lapsed = !!org && (org.status === "canceled"
    || (org.status === "past_due" && !(org.grace_ends_at && new Date(org.grace_ends_at) > new Date())));
  return {
    seats: org?.seat_limit_override ?? plan?.seat_limit ?? null,
    groups: plan?.max_groups ?? null,
    uploadMb: plan?.max_upload_mb ?? 50,
    shoutingBlocked: lapsed || !!org?.suspended_at,
  };
}

// Group names: the same limit whether the group is being created or renamed.
export const GROUP_NAME_MAX = 30;

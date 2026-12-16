// The developer's organization tools: talking to the dev-admin function, and how an organization is described.
import { supabase, type OrgStatus } from "./supabase";

export interface OrgRow {
  id: string; name: string; plan_key: string; status: OrgStatus; suspended_at: string | null; billing_email: string | null;
  seat_limit_override: number | null; seat_limit: number | null;
  paying: boolean; // has a Stripe subscription
  seats_used: number; has_developer: boolean;
  logo_path?: string | null; logo_dark_path?: string | null;
  creator: { id: string; full_name: string; username: string | null } | null;
}
export interface PlanOption { key: string; name: string; seat_limit: number | null }
export interface Unassigned { id: string; full_name: string; username: string | null }
export interface OrgList { orgs: OrgRow[]; plans: PlanOption[]; unassigned: Unassigned[] }

export function orgState(o: OrgRow): { label: string; bad: boolean } {
  if (o.suspended_at) return { label: "suspended", bad: true };
  if (o.status === "canceled") return { label: "canceled", bad: true };
  if (o.status === "past_due") return { label: "overdue", bad: true };
  return { label: o.paying ? "paid" : "free", bad: false };
}

// Returns the function's answer, or its refusal in plain words with the form field it is about (never throws).
export async function devAdmin<T = unknown>(body: Record<string, unknown>): Promise<{ data?: T; error?: string; field?: string }> {
  const { data, error } = await supabase.functions.invoke("dev-admin", { body });
  if (!error) return { data: data as T };
  const res = (error as { context?: Response }).context;
  const refusal = res ? await res.json().then((j: { error?: string; field?: string }) => j).catch(() => undefined) : undefined;
  return { error: refusal?.error ?? "Could not reach the server. Try again.", field: refusal?.field };
}

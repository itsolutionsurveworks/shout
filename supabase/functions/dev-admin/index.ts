// The developer's Organizations screen talks to this. Developers only; what changes something, and every
// time messages are read, is recorded (dev_actions).
//   list        every organization with its seats, creator and whether it pays
//   create      a free organization with its creator (the password is returned once)
//   update      name, plan, seats, billing email
//   suspend     stop (or allow again) shouting, separately from payment
//   delete      cancel Stripe, remove its accounts, photos and data for good
//   move        put one person in another organization
//   read_log    an organization's messages
// People inside an organization (add, reset, deactivate, delete, creator) go through manage-members.
//
// Deploy with the normal JWT check:  supabase functions deploy dev-admin
import Stripe from "npm:stripe@18";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { caller, preflight, reply, type Caller } from "../_shared/http.ts";
import { EMAIL_RE, USERNAME_RE, isReserved, loginEmail, normalizeUsername, slugify } from "../_shared/rules.ts";
import { makePassword } from "../_shared/passwords.ts";
import { placeAccount } from "../_shared/accounts.ts";
import { record } from "../_shared/record.ts";

const MAX_SEATS = 10_000;
const LOG_PAGE = 200;
// The same columns as the app's audit view (src/components/audit/conversations.ts).
const LOG_COLUMNS = "id, batch_id, group_id, sender_id, recipient_id, message, status, created_at, acknowledged_at, sender:sender_id(full_name), recipient:recipient_id(full_name)";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return preflight(req);
  if (req.method !== "POST") return reply(req, { error: "Use POST." }, 405);

  const who = await caller(req);
  if (!who) return reply(req, { error: "Sign in again." }, 401);
  if (who.role !== "developer") return reply(req, { error: "Only the developer can do this." }, 403);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return reply(req, { error: "Bad request." }, 400); }

  switch (b.action) {
    case "list": return await list(req, who);
    case "create": return await create(req, who, b);
    case "update": return await update(req, who, b);
    case "suspend": return await suspend(req, who, String(b.org_id ?? ""), b.on === true);
    case "delete": return await remove(req, who, String(b.org_id ?? ""), String(b.confirm ?? ""));
    case "move": return await move(req, who, String(b.user_id ?? ""), String(b.org_id ?? ""));
    case "read_log": return await readLog(req, who, String(b.org_id ?? ""), b.before ? String(b.before) : null);
    default: return reply(req, { error: "Unknown action." }, 400);
  }
});

// deno-lint-ignore no-explicit-any
type Row = any;

async function list(req: Request, who: Caller) {
  const [orgs, plans, people, bills] = await Promise.all([
    who.admin.from("organizations").select("*").order("name"),
    who.admin.from("plans").select("key, name, seat_limit").order("name"),
    who.admin.from("profiles").select("id, full_name, username, role, org_id, disabled").limit(10_000),
    who.admin.from("billing_accounts").select("org_id, stripe_subscription_id"),
  ]);
  const failed = orgs.error ?? plans.error ?? people.error ?? bills.error;
  if (failed) { console.error("list failed", failed.message); return reply(req, { error: "Could not load the organizations." }, 500); }
  const paying = new Set((bills.data as Row[]).filter((x) => x.stripe_subscription_id).map((x) => x.org_id));
  const out = (orgs.data as Row[]).map((o) => {
    const members = (people.data as Row[]).filter((p) => p.org_id === o.id);
    const owner = members.find((p) => p.role === "owner");
    return {
      id: o.id, name: o.name, plan_key: o.plan_key, status: o.status, suspended_at: o.suspended_at ?? null,
      billing_email: o.billing_email ?? null, seat_limit_override: o.seat_limit_override ?? null,
      seat_limit: o.seat_limit_override ?? (plans.data as Row[]).find((p) => p.key === o.plan_key)?.seat_limit ?? null,
      paying: paying.has(o.id),
      seats_used: members.filter((p) => p.role !== "developer").length,
      has_developer: members.some((p) => p.role === "developer"),
      creator: owner ? { id: owner.id, full_name: owner.full_name, username: owner.username } : null,
    };
  });
  const unassigned = (people.data as Row[]).filter((p) => !p.org_id && p.role !== "developer")
    .map((p) => ({ id: p.id, full_name: p.full_name, username: p.username }));
  return reply(req, { orgs: out, plans: plans.data, unassigned });
}

const cleanName = (v: unknown) => String(v ?? "").trim();
const badName = (n: string) => n.length < 2 || n.length > 80;
// null = no limit beyond the plan's. NaN = not a usable number.
function seatsFrom(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= MAX_SEATS ? n : NaN;
}

async function create(req: Request, who: Caller, b: Record<string, unknown>) {
  const name = cleanName(b.name);
  const fullName = cleanName(b.full_name);
  const username = normalizeUsername(b.username);
  const planKey = String(b.plan_key ?? "");
  const seats = seatsFrom(b.seats);
  const field = (f: string, error: string) => reply(req, { error, field: f }, 400);
  if (badName(name)) return field("name", "Organization name: 2 to 80 characters.");
  if (badName(fullName)) return field("full_name", "Creator's name: 2 to 80 characters.");
  if (!USERNAME_RE.test(username) || isReserved(username)) return field("username", "Username: 3 to 30 letters, digits, dots, dashes or underscores.");
  if (Number.isNaN(seats)) return field("seats", `Seats: 1 to ${MAX_SEATS}, or empty for the plan's own.`);
  const { data: plan } = await who.admin.from("plans").select("key").eq("key", planKey).maybeSingle();
  if (!plan) return field("plan_key", "Choose a plan.");
  const { count: taken } = await who.admin.from("profiles").select("id", { head: true, count: "exact" }).eq("username", username);
  if (taken) return field("username", "That username is taken.");

  let slug = slugify(name);
  for (let n = 2; n < 50; n++) {
    const { count } = await who.admin.from("organizations").select("id", { head: true, count: "exact" }).eq("slug", slug);
    if (!count) break;
    slug = `${slugify(name).slice(0, 36)}-${n}`;
  }
  const orgId = crypto.randomUUID();
  const { error: orgErr } = await who.admin.from("organizations")
    .insert({ id: orgId, name, slug, plan_key: planKey, seat_limit_override: seats });
  if (orgErr) { console.error("create organization failed", orgErr.message); return reply(req, { error: "Could not create the organization." }, 500); }

  const password = makePassword();
  const { data: made, error: userErr } = await who.admin.auth.admin.createUser({
    email: loginEmail(username), password, email_confirm: true, user_metadata: { full_name: fullName },
  });
  const placeErr = made?.user
    ? await placeAccount(who.admin, made.user.id, { org_id: orgId, role: "owner", username })
    : userErr?.message ?? "no user";
  if (placeErr) {
    console.error("creator account failed", placeErr);
    await who.admin.from("organizations").delete().eq("id", orgId); // nothing half-made stays behind
    return reply(req, { error: "Could not create the creator's account." }, 500);
  }
  await who.admin.from("organizations").update({ created_by: made!.user!.id }).eq("id", orgId);
  await record(who.admin, who.id, "created an organization", orgId, username);
  return reply(req, { org_id: orgId, username, password });
}

async function update(req: Request, who: Caller, b: Record<string, unknown>) {
  const orgId = String(b.org_id ?? "");
  const { data: org } = await who.admin.from("organizations").select("*").eq("id", orgId).maybeSingle();
  if (!org) return reply(req, { error: "That organization no longer exists." }, 404);
  const name = cleanName(b.name);
  const planKey = String(b.plan_key ?? "");
  const seats = seatsFrom(b.seats);
  const email = String(b.billing_email ?? "").trim().toLowerCase();
  const field = (f: string, error: string) => reply(req, { error, field: f }, 400);
  if (badName(name)) return field("name", "Organization name: 2 to 80 characters.");
  if (Number.isNaN(seats)) return field("seats", `Seats: 1 to ${MAX_SEATS}, or empty for the plan's own.`);
  if (email && !EMAIL_RE.test(email)) return field("billing_email", "Enter a valid email, or leave it empty.");
  const { data: plan } = await who.admin.from("plans").select("key").eq("key", planKey).maybeSingle();
  if (!plan) return field("plan_key", "Choose a plan.");

  // A paying organization's seats are what it pays for, so the change is made in Stripe (and bills them).
  const { data: bill } = await who.admin.from("billing_accounts").select("stripe_subscription_id").eq("org_id", orgId).maybeSingle();
  if (bill?.stripe_subscription_id && seats !== org.seat_limit_override) {
    if (seats === null) return field("seats", "A paying organization needs a number of seats.");
    const key = Deno.env.get("STRIPE_SECRET_KEY");
    if (!key) return reply(req, { error: "Payments are not set up." }, 503);
    try {
      const stripe = new Stripe(key, { httpClient: Stripe.createFetchHttpClient() });
      const sub = await stripe.subscriptions.retrieve(bill.stripe_subscription_id);
      await stripe.subscriptions.update(sub.id, { items: [{ id: sub.items.data[0].id, quantity: seats }] });
    } catch (e) {
      console.error("Stripe seat change failed", e);
      return reply(req, { error: "Stripe did not accept the seat change. Nothing was saved." }, 502);
    }
    await who.admin.from("billing_accounts").update({ quantity: seats }).eq("org_id", orgId);
  }

  const { error } = await who.admin.from("organizations")
    .update({ name, plan_key: planKey, seat_limit_override: seats, billing_email: email || null }).eq("id", orgId);
  if (error) { console.error("update organization failed", error.message); return reply(req, { error: "Could not save." }, 500); }
  await record(who.admin, who.id, "changed an organization", orgId,
    seats !== org.seat_limit_override ? `seats ${org.seat_limit_override ?? "plan"} → ${seats ?? "plan"}` : undefined);
  return reply(req, { ok: true });
}

async function suspend(req: Request, who: Caller, orgId: string, on: boolean) {
  const { data: org } = await who.admin.from("organizations").select("id").eq("id", orgId).maybeSingle();
  if (!org) return reply(req, { error: "That organization no longer exists." }, 404);
  const { error } = await who.admin.from("organizations").update({ suspended_at: on ? new Date().toISOString() : null }).eq("id", orgId);
  if (error) { console.error("suspend failed", error.message); return reply(req, { error: "Could not change it." }, 500); }
  await record(who.admin, who.id, on ? "suspended an organization" : "lifted a suspension", orgId);
  return reply(req, { ok: true });
}

// Empties one folder of a storage bucket (a person's or a group's photos, or an organization's logo).
async function removeFolder(db: SupabaseClient, bucket: string, folder: string) {
  for (let round = 0; round < 20; round++) {
    const { data, error } = await db.storage.from(bucket).list(folder, { limit: 100 });
    if (error || !data?.length) return;
    const { error: gone } = await db.storage.from(bucket).remove(data.map((f) => `${folder}/${f.name}`));
    if (gone) return console.error("Could not remove files", bucket, folder, gone.message);
  }
}

// In this order, so that running it again after a failure finishes the job: stop the payments, remove the
// accounts, then the organization (its groups, shouts and billing record go with it).
async function remove(req: Request, who: Caller, orgId: string, confirm: string) {
  const { data: org } = await who.admin.from("organizations").select("id, name").eq("id", orgId).maybeSingle();
  if (!org) return reply(req, { error: "That organization no longer exists." }, 404);
  if (confirm.trim() !== org.name) return reply(req, { error: "Type the organization's name exactly to delete it." }, 400);
  const { data: members, error: membersErr } = await who.admin.from("profiles").select("id, role").eq("org_id", orgId);
  if (membersErr) return reply(req, { error: "Could not read its people. Try again." }, 500);
  if ((members as Row[]).some((m) => m.role === "developer")) {
    return reply(req, { error: "A developer account is in this organization. Move it out first." }, 400);
  }

  const { data: bill } = await who.admin.from("billing_accounts").select("stripe_subscription_id").eq("org_id", orgId).maybeSingle();
  if (bill?.stripe_subscription_id) {
    const key = Deno.env.get("STRIPE_SECRET_KEY");
    if (!key) return reply(req, { error: "Payments are not set up, so its subscription can't be canceled." }, 503);
    try {
      const stripe = new Stripe(key, { httpClient: Stripe.createFetchHttpClient() });
      const sub = await stripe.subscriptions.retrieve(bill.stripe_subscription_id);
      if (sub.status !== "canceled") await stripe.subscriptions.cancel(sub.id);
    } catch (e) {
      // One Stripe no longer knows (the keys were changed) cannot charge anyone.
      if ((e as { code?: string }).code !== "resource_missing") {
        console.error("Stripe cancel failed", e);
        return reply(req, { error: "Stripe did not cancel the subscription, so nothing was deleted." }, 502);
      }
    }
  }

  // Recorded first: after this point it cannot be undone.
  if (!(await record(who.admin, who.id, "deleted an organization", orgId, `${(members as Row[]).length} people`))) {
    return reply(req, { error: "Could not record this, so nothing was deleted." }, 500);
  }

  const { data: groups } = await who.admin.from("groups").select("id").eq("org_id", orgId);
  for (const g of (groups ?? []) as Row[]) await removeFolder(who.admin, "group-avatars", g.id);
  await removeFolder(who.admin, "org-logos", orgId);
  for (const m of members as Row[]) {
    await removeFolder(who.admin, "avatars", m.id);
    await removeFolder(who.admin, "chat-images", m.id);
    const { error } = await who.admin.auth.admin.deleteUser(m.id);
    if (error) {
      console.error("delete account failed", m.id, error.message);
      return reply(req, { error: "Some accounts could not be removed. Delete again to finish." }, 500);
    }
  }
  const { error } = await who.admin.from("organizations").delete().eq("id", orgId);
  if (error) { console.error("delete organization failed", error.message); return reply(req, { error: "Could not finish. Delete again." }, 500); }
  return reply(req, { ok: true });
}

async function move(req: Request, who: Caller, userId: string, orgId: string) {
  const [{ data: p }, { data: org }] = await Promise.all([
    who.admin.from("profiles").select("id, username, role, org_id").eq("id", userId).maybeSingle(),
    who.admin.from("organizations").select("id").eq("id", orgId).maybeSingle(),
  ]);
  if (!p || !org) return reply(req, { error: "That person or organization no longer exists." }, 404);
  if (p.role === "developer") return reply(req, { error: "Developer accounts are moved in the Supabase dashboard." }, 400);
  if (p.role === "owner") return reply(req, { error: "Make someone else the creator first." }, 400);
  if (p.org_id === orgId) return reply(req, { ok: true });
  // The database takes them out of the old groups and checks the seat limit.
  const { error } = await who.admin.from("profiles").update({ org_id: orgId }).eq("id", userId);
  if (error) return reply(req, { error: /seat limit/i.test(error.message) ? "No seats left there." : "Could not move them." }, 409);
  await record(who.admin, who.id, "moved a person here", orgId, p.username);
  return reply(req, { ok: true });
}

async function readLog(req: Request, who: Caller, orgId: string, before: string | null) {
  // Recorded before anything is read; if it cannot be recorded, nothing is shown.
  if (!(await record(who.admin, who.id, before ? "read older messages" : "read messages", orgId))) {
    return reply(req, { error: "Could not record this, so the messages are not shown." }, 500);
  }
  let q = who.admin.from("notifications").select(LOG_COLUMNS).eq("org_id", orgId).order("created_at", { ascending: false }).limit(LOG_PAGE);
  if (before) q = q.lt("created_at", before);
  const { data, error } = await q;
  if (error) { console.error("read_log failed", error.message); return reply(req, { error: "Could not load the messages." }, 500); }
  return reply(req, { rows: data, more: (data?.length ?? 0) === LOG_PAGE });
}

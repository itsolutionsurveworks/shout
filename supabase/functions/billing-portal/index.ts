// "Manage billing" in the app: returns a link to Stripe's customer portal, where the creator changes the
// number of seats, updates the card, downloads invoices or cancels. Only the creator of an organization
// (or a developer, for their own) can ask for it.
//
// Deploy with the normal JWT check:  supabase functions deploy billing-portal
import Stripe from "npm:stripe@18";
import { caller, mayManage, preflight, reply } from "../_shared/http.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return preflight(req);
  if (req.method !== "POST") return reply(req, { error: "Use POST." }, 405);

  const key = Deno.env.get("STRIPE_SECRET_KEY");
  if (!key) return reply(req, { error: "Payments are not set up yet." }, 503);

  const who = await caller(req);
  if (!who) return reply(req, { error: "Sign in again." }, 401);
  if (!mayManage(who)) return reply(req, { error: "Only the creator of the organization can manage billing." }, 403);

  const { data: bill } = await who.admin.from("billing_accounts").select("stripe_customer_id").eq("org_id", who.orgId).maybeSingle();
  if (!bill?.stripe_customer_id) return reply(req, { error: "This organization has no subscription." }, 404);

  try {
    const stripe = new Stripe(key, { httpClient: Stripe.createFetchHttpClient() });
    const session = await stripe.billingPortal.sessions.create({
      customer: bill.stripe_customer_id,
      return_url: Deno.env.get("SITE_URL") ?? undefined,
    });
    return reply(req, { url: session.url });
  } catch (e) {
    console.error("Portal session failed", e);
    return reply(req, { error: "Could not open billing. Try again." }, 502);
  }
});

// Small helpers shared by the Edge Functions: JSON replies, CORS, and who is calling.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

// The sign-up page calls create-checkout from the browser, so it needs CORS. SITE_URL is the page's
// own address (no trailing slash); every other origin is refused, except localhost for testing.
// The desktop app's functions (manage-members, billing-portal) are called with a signed-in user's token,
// which is the real protection, so they accept any origin.
export function corsHeaders(req: Request, strict: boolean): HeadersInit {
  const origin = req.headers.get("origin") ?? "";
  const site = Deno.env.get("SITE_URL") ?? "";
  const allowed = !strict || origin === site || /^http:\/\/localhost(:\d+)?$/.test(origin);
  return {
    "Access-Control-Allow-Origin": allowed ? (strict ? origin : "*") : site,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

export function reply(req: Request, body: unknown, status = 200, strict = false): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req, strict), "Content-Type": "application/json" },
  });
}

export const preflight = (req: Request, strict = false) =>
  new Response(null, { status: 204, headers: corsHeaders(req, strict) });

// Full access to the database. Only ever used inside these functions, never sent to the app.
export function serviceClient(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface Caller {
  admin: SupabaseClient;
  id: string;
  role: string;
  orgId: string | null;
}

// Who is calling? Reads the signed-in user from the token, then their profile with the service client.
// Returns null when the token is missing, invalid, or the account is deactivated.
export async function caller(req: Request): Promise<Caller | null> {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const admin = serviceClient();
  const { data: auth, error } = await admin.auth.getUser(token);
  if (error || !auth.user) return null;
  const { data: p } = await admin.from("profiles").select("id, role, org_id, disabled").eq("id", auth.user.id).single();
  if (!p || p.disabled) return null;
  return { admin, id: p.id, role: p.role, orgId: p.org_id };
}

// The creator of an organization, or a developer (the platform owner), in their own organization.
export const mayManage = (c: Caller) => (c.role === "owner" || c.role === "developer") && !!c.orgId;

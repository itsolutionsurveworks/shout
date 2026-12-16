import { createClient, type RealtimeChannel } from "@supabase/supabase-js";
import { backoffFetch } from "./backoff";

// "owner" is the creator of an organization: the person who paid for it (shown as "creator").
export type Role = "owner" | "admin" | "sender" | "receiver" | "developer";

// Creators and developers get everything admins get. Creators add the Members tool and their audit log;
// developers add the Dev section.
export const isAdminRole = (r: Role | undefined) => r === "admin" || r === "owner" || r === "developer";
export const isOwnerRole = (r: Role | undefined) => r === "owner";
// The developer role is shown as "dev" and the owner role as "creator" everywhere in the UI.
export const roleLabel = (r: Role) => (r === "developer" ? "dev" : r === "owner" ? "creator" : r);

// People sign in with a username. Supabase Auth wants an email, so a hidden one is made from it
// (nobody sees or types it). It must match the domain the accounts were created with.
const INTERNAL_DOMAIN = (import.meta.env.VITE_INTERNAL_DOMAIN as string | undefined) || "shout.com";
export const loginEmail = (username: string) => {
  const u = username.trim().toLowerCase();
  return u.includes("@") ? u : `${u}@${INTERNAL_DOMAIN}`; // an address typed in full is used as it is
};

export interface HeaderMessage {
  message: string;
  enabled: boolean;
}
export type NotifStatus = "sent" | "delivered" | "acknowledged";

export interface Profile {
  id: string;
  email: string;
  // What the person types to sign in. Optional only for data cached before usernames existed.
  username?: string | null;
  // Deactivated by the creator: cannot sign in and sees nothing.
  disabled?: boolean;
  full_name: string;
  department: string;
  role: Role;
  avatar_url: string | null;
  is_online: boolean;
  // Organization the account belongs to; null until one is assigned (or before organizations.sql is applied).
  org_id?: string | null;
  // Build the account last ran (reported by report_app_version); null if never reported.
  app_version?: string | null;
  app_version_at?: string | null;
  // Not stored: set on people shown from outside your own organization (lib/outside.ts).
  org_name?: string;
}

// Plans and organizations (supabase/organizations.sql). A null limit means "no limit".
export interface Plan {
  key: string;
  name: string;
  seat_limit: number | null;
  history_days: number | null;
  max_groups: number | null;
  max_upload_mb: number;
  features: Record<string, boolean>;
}
export type OrgStatus = "active" | "past_due" | "canceled";
export interface Organization {
  id: string;
  name: string;
  slug: string;
  // Set by a paid sign-up: the organization has a subscription.
  billing_email?: string | null;
  plan_key: string;
  seat_limit_override: number | null;
  status: OrgStatus;
  grace_ends_at: string | null;
  trial_ends_at: string | null;
  // Set by a developer: no shouting until lifted. Separate from payment, so a payment does not lift it.
  suspended_at?: string | null;
  // A developer's settings for this organization alone (supabase/org_targets.sql); null means everyone's.
  header_message?: string | null;
  theme_key?: string | null;
  pushed_at?: string | null;
  // The company logo, as files in the org-logos bucket (supabase/org_logo.sql, lib/orgLogo.ts).
  logo_path?: string | null;
  logo_dark_path?: string | null;
}

export interface QuickShout {
  id: string;
  owner_id: string;
  text: string;
  created_at: string;
}

export interface Notification {
  id: string;
  sender_id: string;
  recipient_id: string;
  message: string;
  status: NotifStatus;
  batch_id: string | null;
  group_id: string | null;
  created_at: string;
  delivered_at: string | null;
  acknowledged_at: string | null;
}

// The username is remembered for pre-filling the sign-in form. The password is kept only when asked for
// ("Remember me"), by Windows and not by this app (lib/remember.ts).
export const REMEMBERED_EMAIL_KEY = "shout.rememberedEmail";

// Session persists in the WebView's localStorage (survives restarts) and stays signed in
// until the user signs out or the session is revoked.
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  { auth: { persistSession: true, autoRefreshToken: true }, global: { fetch: backoffFetch },
    // Websocket reconnects back off too (1s, 2s, 5s, 10s, 30s, then every 60s), so a blocked or
    // down project is not hit with a handshake every second by every open app.
    realtime: { reconnectAfterMs: (tries: number) => [1_000, 2_000, 5_000, 10_000, 30_000][tries - 1] ?? 60_000 } },
);

// Starts a live (Realtime) channel, after the sign-in has been read. Use this, never channel.subscribe():
// a channel joined before that is joined as nobody, row security then sends it no changes, and no error
// is reported. Shouts would only turn up with the backup check, minutes later.
export function listen(channel: RealtimeChannel, onStatus?: (status: string) => void) {
  void supabase.auth.getSession()
    .then(() => supabase.realtime.setAuth()) // hands the signed-in token to the connection
    .catch((e) => console.warn("Could not sign in the live connection", e))
    .then(() => {
      // It may have been closed again while waiting.
      if (supabase.getChannels().includes(channel)) channel.subscribe(onStatus);
    });
}

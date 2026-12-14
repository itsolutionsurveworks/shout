import { createClient, type RealtimeChannel } from "@supabase/supabase-js";
import { backoffFetch } from "./backoff";

export type Role = "admin" | "sender" | "receiver" | "developer";

// Developers get everything admins get, plus the Dev section.
export const isAdminRole = (r: Role | undefined) => r === "admin" || r === "developer";
// The developer role is shown as "dev" everywhere in the UI.
export const roleLabel = (r: Role) => (r === "developer" ? "dev" : r);

export interface HeaderMessage {
  message: string;
  enabled: boolean;
}
export type NotifStatus = "sent" | "delivered" | "acknowledged";

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  department: string;
  role: Role;
  avatar_url: string | null;
  is_online: boolean;
  // Build the account last ran (reported by report_app_version); null if never reported.
  app_version?: string | null;
  app_version_at?: string | null;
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

// Only the email is remembered for pre-filling the sign-in form. The password is never stored.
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

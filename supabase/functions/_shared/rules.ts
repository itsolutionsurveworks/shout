// Rules for names and passwords, kept in one place so sign-up and the Members tool agree.

// 3-30 characters: lowercase letters, digits, dot, dash, underscore; must start with a letter or digit.
// Mirrors profiles_username_format in supabase/billing.sql and src/lib/members.ts.
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/;

// Names that would look official or collide with the system.
const RESERVED = new Set([
  "admin", "administrator", "root", "support", "help", "shout", "owner", "creator", "system", "staff",
  "developer", "dev", "billing", "security", "postmaster", "noreply", "null", "undefined",
]);
export const isReserved = (u: string) => RESERVED.has(u);

export const normalizeUsername = (u: unknown) => String(u ?? "").trim().toLowerCase();

// "Acme Co. (Cebu)" -> "acme-co-cebu"
export function slugify(name: string): string {
  const s = name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return s || "org";
}

// bcrypt only reads the first 72 bytes, so longer passwords are refused rather than silently cut.
export function passwordProblem(password: string, username: string): string | null {
  if (password.length < 8) return "Use at least 8 characters.";
  if (new TextEncoder().encode(password).length > 72) return "Use at most 72 characters.";
  if (password.toLowerCase().includes(username)) return "The password must not contain the username.";
  return null;
}

// However an invite code was typed or pasted: capitals, no dash or spaces.
export const normalizeCode = (c: unknown) => String(c ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// The hidden address Supabase Auth needs. People never see or type it.
export const loginEmail = (username: string) => `${username}@${Deno.env.get("INTERNAL_DOMAIN") ?? "shout.com"}`;

// Signing up a new organization from the app: the form's checks, and asking the create-checkout function
// for Stripe's payment page. The organization and the account are made only after payment, by the
// stripe-webhook function.
import { supabase } from "./supabase";
import { USERNAME_RE } from "./members";

// Signing up is closed until payments are live: the button is not shown. A build opens it with
// VITE_SIGN_UP=open (the screen tests do, for the sections that use the form).
export const SIGN_UP_OPEN = import.meta.env.VITE_SIGN_UP === "open";

export const MIN_SEATS = 5; // create-checkout enforces the same
export const MAX_SEATS = 500;

export interface SignUp {
  org_name: string;
  full_name: string;
  username: string;
  password: string;
  seats: number;
  billing_email: string;
}
export type SignUpField = keyof SignUp;

// The rules for a password someone chooses themselves (the server's are in _shared/rules.ts).
export function passwordProblem(password: string, username: string): string | null {
  if (password.length < 8) return "Use at least 8 characters.";
  if (new TextEncoder().encode(password).length > 72) return "Use at most 72 characters.";
  if (username && password.toLowerCase().includes(username)) return "The password must not contain the username.";
  return null;
}

// The server checks everything again (supabase/functions/_shared/rules.ts); these only save a round trip.
export function checkSignUp(v: SignUp): Partial<Record<SignUpField, string>> {
  const e: Partial<Record<SignUpField, string>> = {};
  if (v.org_name.length < 2) e.org_name = "Enter your organization's name.";
  if (v.full_name.length < 2) e.full_name = "Enter your full name.";
  if (!USERNAME_RE.test(v.username)) e.username = "Use 3 to 30 letters, digits, dots, dashes or underscores.";
  const password = passwordProblem(v.password, v.username);
  if (password) e.password = password;
  if (!(Number.isInteger(v.seats) && v.seats >= MIN_SEATS && v.seats <= MAX_SEATS)) e.seats = `${MIN_SEATS} to ${MAX_SEATS} people.`;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.billing_email)) e.billing_email = "Enter a valid email.";
  return e;
}

// The unpaid sign-up this computer started. Sent back on the next try, so it replaces the old one instead
// of finding its own username taken.
const PENDING_KEY = "shout.pendingSignup";
export const forgetPendingSignUp = () => localStorage.removeItem(PENDING_KEY);

// Asking a function that is open to people who are not signed in: its answer, or a plain-words error and the
// box it belongs to (never throws).
export async function askPublic<T, F extends string>(name: string, body: Record<string, unknown>): Promise<{ data?: T; error?: string; field?: F }> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (!error && data) return { data: data as T };
  // A refusal carries its reason in the response body.
  const res = (error as { context?: unknown } | null)?.context;
  const why: { error?: string; field?: F } = res instanceof Response ? await res.json().catch(() => ({})) : {};
  return { error: why.error ?? "Could not reach the server. Check your connection and try again.", field: why.field };
}

// The payment page's address, or a plain-words error (never throws).
export async function startCheckout(v: SignUp): Promise<{ url?: string; error?: string; field?: SignUpField }> {
  const previous = localStorage.getItem(PENDING_KEY) ?? undefined;
  const { data, error, field } = await askPublic<{ url?: string; id?: string }, SignUpField>("create-checkout", { ...v, previous });
  if (data?.url) {
    if (data.id) localStorage.setItem(PENDING_KEY, data.id);
    return { url: data.url };
  }
  return { error: error ?? "Could not reach the server. Check your connection and try again.", field };
}

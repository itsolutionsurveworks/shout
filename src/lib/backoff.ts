import { allowRead, recordRequest } from "./netstats";
import { logLine } from "./devlog";

// Egress guard around every Supabase request.
//
// When the server answers 402 (quota exceeded), 429 or 5xx, AUTOMATIC traffic pauses for a while
// (30s, doubling up to 5 min): reads and the background token refresh. Anything a person does
// (sign in, send, reply, acknowledge, save) always goes through, so a shout is never held back.
//
// Network failures do not start a pause: nothing reached the server, so no quota was used, and
// supabase-js already limits its own retries.
const FIRST_PAUSE_MS = 30_000;
const MAX_PAUSE_MS = 300_000;

let blockedUntil = 0;
let failures = 0;

const reply = (status: number, message: string) =>
  new Response(JSON.stringify({ message }), { status, headers: { "Content-Type": "application/json" } });

// How long automatic reads stay paused, for the developer panel.
export const pauseLeftMs = () => Math.max(0, blockedUntil - Date.now());

export const backoffFetch: typeof fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url);
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const isApi = url.pathname.startsWith("/rest/v1/") || url.pathname.startsWith("/auth/v1/");
  const isRefresh = url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token";
  const isRead = isApi && (method === "GET" || method === "HEAD");

  // One line in the developer panel's log: the path only, never the query or the body.
  const at = new Date();
  const started = performance.now();
  const log = (status: number, ms: number, bytes?: number, note?: string) => {
    if (!isApi) return;
    const path = url.pathname.slice(1);
    logLine({ kind: "request", method, status, ms, bytes, text: note ? `${path} (${note})` : path }, at);
  };

  // A token refresh must be answered with 503 when it can't go through: the auth library keeps the
  // session on 503, but signs the user out on 402 or 429.
  const held = (message: string) => {
    log(isRefresh ? 503 : 429, 0, undefined, "held back, not sent");
    return reply(isRefresh ? 503 : 429, message);
  };

  if ((isRead || isRefresh) && Date.now() < blockedUntil) {
    const secs = Math.ceil((blockedUntil - Date.now()) / 1000);
    return held(`Server unavailable. Try again in ${secs} s.`);
  }
  // Read budget (see netstats.ts): a runaway loop can't burn the quota. Writes are never limited.
  if (isRead && !allowRead()) return held("Read limit reached for this hour. Try again later.");

  let res: Response;
  try {
    res = await fetch(input, init);
  } catch (e) {
    log(0, Math.round(performance.now() - started), undefined, "network error");
    throw e;
  }
  const ms = Math.round(performance.now() - started);
  const failed = res.status === 402 || res.status === 429 || res.status >= 500;
  if (!failed) {
    failures = 0;
    blockedUntil = 0;
  } else if (Date.now() >= blockedUntil) {
    // Requests that were already in flight when the pause started must not lengthen it.
    failures += 1;
    blockedUntil = Date.now() + Math.min(FIRST_PAUSE_MS * 2 ** (failures - 1), MAX_PAUSE_MS);
  }

  if (isApi) {
    // Meter: size from Content-Length when the server sends it, otherwise from a copy of the body.
    const len = Number(res.headers.get("content-length"));
    const key = `${method} ${url.pathname.replace(/^\/(rest|auth)\/v1\//, "$1/")}`;
    const done = (bytes: number) => {
      recordRequest(key, bytes);
      log(res.status, ms, bytes);
    };
    if (len > 0) done(len);
    else res.clone().arrayBuffer().then((b) => done(b.byteLength)).catch(() => done(0));
  }
  if (isRefresh && (res.status === 402 || res.status === 429)) return reply(503, "Server unavailable.");
  return res;
};

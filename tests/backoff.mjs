// Checks src/lib/backoff.ts:  npm run test:backoff
import { build } from "esbuild";
let now = 1_000_000;
Date.now = () => now;
let sent = 0, answer = 200;
globalThis.fetch = async () => {
  sent++;
  if (answer === "offline") throw new TypeError("Failed to fetch");
  return new Response("[]", { status: answer });
};
const bundle = await build({ entryPoints: ["src/lib/backoff.ts"], bundle: true, write: false, format: "esm", platform: "node" });
const { backoffFetch: f } = await import("data:text/javascript," + encodeURIComponent(bundle.outputFiles[0].text));
const base = "https://x.supabase.co";
const get = () => f(`${base}/rest/v1/profiles`, { method: "GET" });
const send = () => f(`${base}/rest/v1/notifications`, { method: "POST" });
const signIn = () => f(`${base}/auth/v1/token?grant_type=password`, { method: "POST" });
const refresh = () => f(`${base}/auth/v1/token?grant_type=refresh_token`, { method: "POST" });

let failed = 0;
const check = (name, ok) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${name}`); };

answer = "offline";
for (let i = 0; i < 6; i++) await get().catch(() => {});
answer = 200;
check("network errors do not lock the app", (await get()).status === 200);

answer = 503;
await Promise.all([get(), get(), get(), get(), get()]); // five in flight at once
let before = sent;
const held = await get();
check("reads pause after a server error", held.status === 429 && sent === before);
check("pause message gives the wait", /Try again in 30 s/.test((await held.json()).message));

answer = 200; before = sent;
now += 31_000;
check("five parallel failures count once (30 s, not 5 min)", (await get()).status === 200 && sent === before + 1);

answer = 402;
await get();
before = sent;
answer = 402;
await send(); await signIn();
check("sending and signing in still reach the server while paused", sent === before + 2);
before = sent;
const r = await refresh();
check("held token refresh answers 503, which keeps the session", r.status === 503 && sent === before);

now += 400_000; answer = 402;
check("a real 402 on refresh is passed on as 503", (await refresh()).status === 503);
now += 400_000; answer = 429;
check("a real 429 on refresh is passed on as 503", (await refresh()).status === 503);
now += 400_000; answer = 401;
check("a rejected refresh token still signs out (401 untouched)", (await refresh()).status === 401);

answer = 500; await get(); now += 1_000;
answer = 200; await send();
check("a successful write ends the pause early", (await get()).status === 200);

process.exit(failed ? 1 : 0);

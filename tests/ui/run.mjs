// Screen tests: builds the app against a fake backend and drives it in headless Edge, several sections at a
// time, each in a browser of its own.
//   npm run test:ui                          everything, screenshots in tests/ui/.out/shots
//   npm run test:ui -- before                same, screenshots in tests/ui/.out/before
//   npm run test:ui -- --only people,sign-up only those sections (names: npm run test:ui -- --list)
// Nothing leaves this machine and the real database is never touched.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { build } from "vite";

const args = process.argv.slice(2);
const sections = [...readFileSync("tests/ui/drive.mjs", "utf8").matchAll(/^"([a-z-]+)": async/gm)].map((m) => m[1]);
if (args.includes("--list")) { console.log(sections.join("\n")); process.exit(0); }
const at = args.indexOf("--only");
const only = at >= 0 ? args.splice(at, 2)[1]?.split(",") ?? [] : [];
const unknown = only.filter((n) => !sections.includes(n));
if (at >= 0 && (!only.length || unknown.length)) { console.log(`No such section: ${unknown.join(", ")}. There are: ${sections.join(", ")}`); process.exit(1); }

process.env.VITE_SUPABASE_URL = "https://mock.local"; // wins over .env
process.env.VITE_SUPABASE_ANON_KEY = "test-key";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const out = "tests/ui/.out";
const shots = `${out}/${args[0] ?? "shots"}`;
const started = Date.now();
const seconds = (since) => `${((Date.now() - since) / 1000).toFixed(0)} s`;

if (!only.length) rmSync(shots, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({ logLevel: "error", build: { outDir: `${out}/dist`, emptyOutDir: true } });
// Sign-up is closed in a normal build (SIGN_UP_OPEN in src/lib/signup.ts). The sections that use its form get a
// build with it open; everything else runs on the normal one.
const OPEN_SIGN_UP = ["sign-up", "invite-code"];
if ((only.length ? only : sections).some((n) => OPEN_SIGN_UP.includes(n))) {
  process.env.VITE_SIGN_UP = "open";
  await build({ logLevel: "error", build: { outDir: `${out}/dist-signup`, emptyOutDir: true } });
  delete process.env.VITE_SIGN_UP;
}
console.log(`built in ${seconds(started)}`);

// One section in its own process and browser. Only what failed is printed; the whole log is kept.
const run = (name) => new Promise((done) => {
  const since = Date.now();
  let log = "";
  const child = spawn(process.execPath, ["tests/ui/drive.mjs", OPEN_SIGN_UP.includes(name) ? `${out}/dist-signup` : `${out}/dist`, shots, version, name]);
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  child.on("close", (code) => {
    const lines = log.split("\n");
    const passed = lines.filter((l) => l.startsWith("PASS ")).length;
    const bad = lines.filter((l) => l && !l.startsWith("PASS "));
    times[name] = Date.now() - since;
    console.log(`${code ? "FAIL" : "ok  "} ${name}: ${passed} passed in ${seconds(since)}`);
    for (const l of bad) console.log(`     ${l}`);
    done({ name, log, code, passed, failed: lines.filter((l) => l.startsWith("FAIL ")).length });
  });
});

// Slowest first, going by the last run, so that no long one is left to run by itself at the end.
let times = {};
try { times = JSON.parse(readFileSync(`${out}/times.json`, "utf8")); } catch { /* first run */ }
const queue = (only.length ? only : sections).slice().sort((a, b) => (times[b] ?? 1e9) - (times[a] ?? 1e9));
const results = [];
const workers = Math.min(queue.length, Math.max(2, Math.min(8, availableParallelism() - 4)));
await Promise.all(Array.from({ length: workers }, async () => {
  while (queue.length) results.push(await run(queue.shift()));
}));
writeFileSync(`${out}/times.json`, JSON.stringify(times));
writeFileSync(`${out}/last.log`, results.map((r) => `== ${r.name}\n${r.log}`).join(""));
const total = (key) => results.reduce((n, r) => n + r[key], 0);
console.log(`${total("passed")} passed, ${total("failed")} failed, ${seconds(started)} in all. Log: ${out}/last.log`);
process.exit(results.some((r) => r.code) ? 1 : 0);

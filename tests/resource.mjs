// Checks src/lib/resource.ts:  npm run test:resource
import { build } from "esbuild";
import assert from "node:assert/strict";

const bundle = await build({
  entryPoints: ["src/lib/resource.ts"], bundle: true, write: false, format: "esm", platform: "browser",
  define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error",
});
const m = await import("data:text/javascript," + encodeURIComponent(bundle.outputFiles[0].text));

let passed = 0, count = 0;
const test = async (name, fn) => { await fn(); passed++; console.log("ok  ", name); };
// A resource with its own key, whose answers are given by hand.
function held(ttl = 60_000) {
  const waiting = [];
  const load = () => new Promise((resolve, reject) => waiting.push({ resolve, reject }));
  return { r: m.resource(`t${++count}`, load, { ttl }), waiting };
}

await test("the same key gives the same data", () => {
  const a = m.resource("same", async () => 1, { ttl: 1000 });
  assert.equal(m.resource("same", async () => 2, { ttl: 1000 }), a);
});
await test("asked twice while on its way, it is fetched once", async () => {
  const { r, waiting } = held();
  const both = [r.ensure(), r.ensure()];
  assert.equal(waiting.length, 1);
  assert.equal(r.loading.value, true);
  waiting[0].resolve("a");
  await Promise.all(both);
  assert.equal(r.data.value, "a");
  assert.equal(r.loading.value, false);
});
await test("it is not fetched again until it has aged, or is marked old", async () => {
  const { r, waiting } = held();
  r.ensure(); waiting[0].resolve("a"); await r.ensure();
  await r.ensure();
  assert.equal(waiting.length, 1);
  m.staleAll();
  r.ensure();
  assert.equal(waiting.length, 2);
  assert.equal(r.data.value, "a", "old data stays on screen meanwhile");
  assert.equal(r.loading.value, false);
  waiting[1].resolve("b"); await r.ensure();
  r.invalidate(); r.ensure();
  assert.equal(waiting.length, 3);
});
await test("past its age limit it is fetched again", async () => {
  const { r, waiting } = held(0);
  r.ensure(); waiting[0].resolve("a"); await new Promise((done) => setTimeout(done, 5));
  r.ensure();
  assert.equal(waiting.length, 2);
});
await test("a failed update keeps the old data and says why", async () => {
  const { r, waiting } = held();
  r.ensure(); waiting[0].resolve("a"); await r.ensure();
  const again = r.refresh(); waiting[1].reject(new Error("no connection")); await again;
  assert.equal(r.data.value, "a");
  assert.equal(r.error.value, "no connection");
});
await test("only the latest request may answer", async () => {
  const { r, waiting } = held();
  const first = r.refresh(), second = r.refresh();
  waiting[1].resolve("new"); await second;
  waiting[0].resolve("old"); await first;
  assert.equal(r.data.value, "new");
});
await test("after sign-out nothing is left, and a late answer is dropped", async () => {
  const { r, waiting } = held();
  r.set("mine");
  const late = r.refresh();
  m.forgetResources();
  assert.equal(r.data.value, null);
  waiting[0].resolve("the last person's"); await late;
  assert.equal(r.data.value, null);
  r.ensure();
  assert.equal(waiting.length, 2, "the next person's is fetched");
});

console.log(`\n${passed} passed`);

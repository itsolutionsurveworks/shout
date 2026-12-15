// Checks src/lib/directoryMerge.ts:  npm run test:directory
import { build } from "esbuild";
import assert from "node:assert/strict";

const bundle = await build({ entryPoints: ["src/lib/directoryMerge.ts"], bundle: true, write: false, format: "esm", platform: "node" });
const m = await import("data:text/javascript," + encodeURIComponent(bundle.outputFiles[0].text));

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log("ok  ", name); };
const P = (id, full_name, extra = {}) => ({ id, full_name, org_id: "org1", role: "receiver", ...extra });
const G = (id, name, members = []) => ({ id, name, avatar_url: null, created_by: null, members });

test("a new person is added and the list stays sorted by name", () => {
  const out = m.upsertPerson([P("2", "Zed"), P("1", "Amy")], P("3", "Mia"));
  assert.deepEqual(out.map((p) => p.id), ["1", "3", "2"]);
});
test("the same person arriving twice (our action, then the push) does not duplicate", () => {
  const once = m.upsertPerson([], P("1", "Amy"));
  const twice = m.upsertPerson(once, P("1", "Amy"));
  assert.equal(twice.length, 1);
});
test("an update changes only the fields it carries and keeps the rest", () => {
  const out = m.upsertPerson([P("1", "Amy", { department: "Sales" })], { id: "1", full_name: "Amy B", role: "sender" });
  assert.equal(out[0].full_name, "Amy B");
  assert.equal(out[0].role, "sender");
  assert.equal(out[0].department, "Sales");
});
test("inputs are never changed", () => {
  const list = Object.freeze([Object.freeze(P("1", "Amy"))]);
  m.upsertPerson(list, P("2", "Bo"));
  m.removePerson(list, "1");
  assert.equal(list.length, 1);
});
test("a person is removed by id; an unknown id changes nothing", () => {
  const list = [P("1", "Amy"), P("2", "Bo")];
  assert.deepEqual(m.removePerson(list, "1").map((p) => p.id), ["2"]);
  assert.equal(m.removePerson(list, "nope").length, 2);
});
test("a person moved to another organization leaves this list", () => {
  const out = m.applyProfileChange([P("1", "Amy")], P("1", "Amy", { org_id: "org2" }), "org1", false);
  assert.equal(out.length, 0);
});
test("a developer sees every organization, so nothing is dropped", () => {
  const out = m.applyProfileChange([], P("1", "Amy", { org_id: "org2" }), "org1", true);
  assert.equal(out.length, 1);
});
test("a person just placed in my organization (org_id now set) is added", () => {
  const out = m.applyProfileChange([], P("1", "Amy", { org_id: "org1" }), "org1", false);
  assert.equal(out.length, 1);
});
test("a group row keeps its members when the push carries none", () => {
  const out = m.upsertGroup([G("g", "Sales", ["1", "2"])], { id: "g", name: "Sales team" });
  assert.equal(out[0].name, "Sales team");
  assert.deepEqual(out[0].members, ["1", "2"]);
});
test("a new group starts empty and groups sort by name", () => {
  const out = m.upsertGroup([G("b", "Beta")], { id: "a", name: "Alpha" });
  assert.deepEqual(out.map((g) => g.id), ["a", "b"]);
  assert.deepEqual(out[0].members, []);
});
test("adding a member twice adds it once; removing an absent member changes nothing", () => {
  let gs = [G("g", "Sales")];
  gs = m.addMember(gs, "g", "1");
  gs = m.addMember(gs, "g", "1");
  assert.deepEqual(gs[0].members, ["1"]);
  gs = m.removeMember(gs, "g", "9");
  assert.deepEqual(gs[0].members, ["1"]);
  gs = m.removeMember(gs, "g", "1");
  assert.deepEqual(gs[0].members, []);
});
test("a member event for a group we do not hold is ignored", () => {
  const gs = [G("g", "Sales")];
  assert.deepEqual(m.addMember(gs, "other", "1"), gs);
});
test("a removed person leaves every group", () => {
  const gs = [G("a", "A", ["1", "2"]), G("b", "B", ["1"]), G("c", "C", ["3"])];
  const out = m.removePersonFromGroups(gs, "1");
  assert.deepEqual(out.map((g) => g.members), [["2"], [], ["3"]]);
});
test("a group is removed by id", () => {
  assert.deepEqual(m.removeGroup([G("a", "A"), G("b", "B")], "a").map((g) => g.id), ["b"]);
});

console.log(`\n${passed} passed`);

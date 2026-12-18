// Drives the built app in headless Edge. Every request to https://mock.local is answered here, so
// nothing leaves the machine. Started by run.mjs: node tests/ui/drive.mjs <dist> <outDir> <version>
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, readdirSync } from "node:fs";
import { join, extname } from "node:path";
import { tmpdir } from "node:os";
import { EDGE } from "./edge.mjs";

const [dist, out, VERSION] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const profileDir = join(tmpdir(), `oas-ui-test-${process.pid}`);
rmSync(profileDir, { recursive: true, force: true });
const edge = spawn(EDGE, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profileDir}`,
  "--no-first-run", "--disable-gpu", "--hide-scrollbars",
  // ".local" names are looked for on the network, which costs 2 s at every start of the app. Nothing is ever
  // sent there anyway: requests are answered below.
  "--host-resolver-rules=MAP mock.local 127.0.0.1", "about:blank"], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let port;
for (let i = 0; i < 100 && !port; i++) {
  await sleep(100);
  const f = join(profileDir, "DevToolsActivePort");
  if (existsSync(f)) port = readFileSync(f, "utf8").split("\n")[0];
}
const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
let busy = 0; // requests still being answered
const waiting = new Map();
const cdp = (method, params = {}) => new Promise((resolve, reject) => {
  waiting.set(++seq, { resolve, reject, method });
  ws.send(JSON.stringify({ id: seq, method, params }));
});

// ---- fake backend ------------------------------------------------------
const uid = (n) => `00000000-0000-0000-0000-0000000000${String(n).padStart(2, "0")}`;
const ME = uid(1), ANA = uid(2), BEN = uid(3), CARA = uid(4), GROUP = uid(20);
const DEV = uid(80), ACME = uid(60), BRAVO = uid(61), HOME = uid(62);
let world, calls, scenario;
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60_000).toISOString();

function makeWorld(o) {
  const person = (id, full_name, role, department) =>
    ({ id, full_name, role, department, email: `${full_name.split(" ")[0].toLowerCase()}@example.test`, avatar_url: null, app_version: id === CARA ? "0.1.17" : VERSION, app_version_at: iso(id === CARA ? 3000 : 20) });
  const note = (i, from, to, message, minsAgo, extra = {}) =>
    ({ id: `n${i}`, sender_id: from, recipient_id: to, message, status: "acknowledged", batch_id: `b${i}`, group_id: null, created_at: iso(minsAgo), delivered_at: iso(minsAgo), acknowledged_at: iso(minsAgo - 1), ...extra });
  const notes = [];
  for (let i = 1; i <= 44; i++) notes.push(note(i, i % 3 ? ME : ANA, i % 3 ? ANA : ME, `Message number ${i}`, 600 - i * 10));
  notes.push(note(90, ANA, ME, "Group notice for everyone", 40, { group_id: GROUP }));
  const world = {
    users: [person(ME, "Riza Santos", o.role, "IT"), person(ANA, "Ana Cruz", "sender", "Front Desk"), person(BEN, "Ben Reyes", "receiver", "Accounting"), person(CARA, "Cara Lim", o.admin ? "admin" : "receiver", "HR")],
    groups: [{ id: GROUP, name: "Front Desk", avatar_url: null, created_by: ME, group_members: [{ user_id: ME }, { user_id: ANA }, { user_id: BEN }] }],
    notes: o.pending ? [
      note(1, ANA, ME, "First: please come to Office 3", 2, { status: "sent", acknowledged_at: null, delivered_at: null }),
      note(2, BEN, ME, "Second: call Ext. 102", 1, { status: "sent", acknowledged_at: null, delivered_at: null }),
    ] : notes,
  };
  if (o.manyNotes) {
    for (let i = 1; i <= 260; i++) world.notes.push(note(1000 + i, i % 2 ? ME : ANA, i % 2 ? ANA : ME, `Older message ${i}`, 700 + i * 10));
    world.notes.push(note(92, BEN, ME, "The form is ready", 30));
  }
  if (o.org) for (const u of world.users) u.org_id = ACME;
  // A developer in an organization of their own, with everyone else in a customer's.
  if (o.multi) {
    for (const u of world.users) u.org_id = u.id === ME ? HOME : ACME;
    world.groups[0].org_id = ACME;
  }
  if (o.fromSupport) world.notes = [note(95, DEV, ME, "We fixed the problem you wrote about", 1, { status: "sent", acknowledged_at: null, delivered_at: null })];
  const org = (id, name, extra = {}) => ({ id, name, slug: name.toLowerCase().replace(/ /g, "-"), plan_key: "team", status: "active", suspended_at: null, billing_email: null, seat_limit_override: 10, seat_limit: 10, paying: false, has_developer: false, ...extra });
  world.orgs = [org(ACME, "Acme Clinic", { paying: true }), org(BRAVO, "Bravo Dental"), org(HOME, "Shout team", { has_developer: true })];
  if (o.unanswered) world.notes.push(note(91, BEN, ME, "Please sign the form at the counter", 5, { status: "delivered", acknowledged_at: null }));
  world.users.find((u) => u.id === BEN).avatar_url = "https://mock.local/gone.png"; // a photo that no longer exists
  const asked = (id, user_id, message, minsAgo, done = false) => ({ id, user_id, message, done, app_version: VERSION, created_at: iso(minsAgo) });
  world.requests = [
    asked("f1", BEN, "Please let me choose a louder sound for shouts.", 90),
    asked("f2", ANA, "A button to copy a message would help at the front desk, because we often type the same names into other programs.", 30),
    asked("f3", CARA, "Dark mode please", 3000, true),
  ];
  // A creator who has just signed up: no one else, nothing said.
  if (o.alone) { world.users = world.users.filter((u) => u.id === ME); world.notes = []; world.groups = []; }
  if (o.longOrg) world.orgs.find((x) => x.id === BRAVO).name = "Northside Veterinary Corporation and Partners";
  return world;
}

function api(method, url, headers, body) {
  const p = url.pathname, q = url.searchParams;
  const single = String(headers.Accept || headers.accept || "").includes("vnd.pgrst.object");
  const eq = (rows) => rows.filter((r) => [...q].every(([k, v]) => {
    if (["select", "order", "limit", "offset", "or"].includes(k)) return true;
    const [op, ...rest] = v.split("."); const val = rest.join(".");
    if (op === "eq") return String(r[k]) === val;
    if (op === "neq") return String(r[k]) !== val;
    if (op === "in") return val.slice(1, -1).split(",").map((s) => s.replace(/"/g, "")).includes(String(r[k]));
    if (op === "is") return r[k] === null;
    if (op === "lt") return Date.parse(r[k]) < Date.parse(val);
    if (op === "lte") return Date.parse(r[k]) <= Date.parse(val);
    return true;
  }));
  const reply = (data, status = 200) => ({ status, data: single && Array.isArray(data) ? data[0] ?? null : data });
  // signing up an organization, and its plan
  if (p === "/functions/v1/create-checkout") {
    if (scenario.takenName && body.username === "ana") return reply({ error: "That username is taken. Choose another.", field: "username" }, 400);
    return reply({ url: "https://checkout.stripe.com/c/pay/test", id: uid(70) });
  }
  if (p === "/functions/v1/billing-portal") return reply({ url: "https://billing.stripe.com/p/session/test" });
  if (p === "/rest/v1/organizations" && scenario.multi) return reply(eq(world.orgs).map((o) => ({ ...o, plans: { key: "team", name: "Team", seat_limit: null, max_upload_mb: 10, features: {} } })));
  if (p === "/rest/v1/rpc/developer_cards") return reply(scenario.support ? [{ id: DEV, full_name: "Jordan Mercado", avatar_url: null }] : []);
  if (p === "/rest/v1/dev_actions") return reply([{ id: 1, action: "read messages", org_name: "Acme Clinic", target: null, at: iso(5) }]);
  if (p === "/rest/v1/dev_mutes") return reply([], method === "GET" ? 200 : 201);
  if (p === "/rest/v1/rpc/taken_usernames") return reply([]);
  if (p === "/rest/v1/rpc/set_org_logo") {
    if (scenario.noLogoSql) return reply({ code: "PGRST202", message: "Could not find the function" }, 404);
    const column = body.p_dark ? "logo_dark_path" : "logo_path";
    const found = world.orgs.find((o) => o.id === body.p_org);
    if (found) found[column] = body.p_path;
    scenario.orgOwn = { ...scenario.orgOwn, [column]: body.p_path };
    return reply(null, 204);
  }
  // joining with an invite code (signed out)
  if (p === "/functions/v1/join-org") {
    if (body.code !== "7KQ2M9XD") return reply({ error: "That code doesn't work. Ask your admin for a new one.", field: "code" }, 400);
    if (body.action === "check") return reply({ org_name: "Acme Trading" });
    if (body.username === "ana") return reply({ error: "That username is taken.", field: "username" }, 409);
    return reply({ ok: true });
  }
  if (p === "/functions/v1/manage-members") {
    if (body.action.startsWith("invite_")) {
      const joined = scenario.invite?.joined ?? [];
      if (body.action === "invite_new") scenario.invite = { code: scenario.invite?.code ? "NEWC2345" : "7KQ2M9XD", expires_at: body.expires_at, joined };
      if (body.action === "invite_expiry") scenario.invite = { ...scenario.invite, expires_at: body.expires_at };
      if (body.action === "invite_off") scenario.invite = { code: null, expires_at: null, joined };
      return reply(scenario.invite ?? { code: null, expires_at: null, joined });
    }
    if (body.action !== "create") return reply({ ok: true });
    return reply({ results: body.members.map((m, i) => ({ index: i, full_name: m.full_name, username: m.username, status: "created", password: `Kite-${1000 + i}-Pond` })) });
  }
  if (p === "/functions/v1/dev-admin") {
    if (body.action === "list") {
      const creator = (id) => (id === ACME ? { id: CARA, full_name: "Cara Lim", username: "cara" } : null);
      return reply({ plans: [{ key: "team", name: "Team", seat_limit: null }], unassigned: [],
        orgs: world.orgs.map((o) => ({ ...o, seats_used: world.users.filter((u) => u.org_id === o.id && u.role !== "developer").length, creator: creator(o.id) })) });
    }
    if (body.action === "create") return reply({ org_id: uid(63), username: body.username, password: "Kite-4821-Pond" });
    if (body.action === "suspend") world.orgs.find((o) => o.id === body.org_id).suspended_at = body.on ? iso(0) : null;
    if (body.action === "read_log") {
      const named = (n) => ({ ...n, sender: world.users.find((u) => u.id === n.sender_id), recipient: world.users.find((u) => u.id === n.recipient_id) });
      return reply({ rows: world.notes.filter((n) => !n.group_id).slice(0, 12).map(named), more: false });
    }
    return reply({ ok: true });
  }
  if (p === "/rest/v1/organizations" && scenario.org) return reply([{ id: uid(60), name: "Acme Clinic", slug: scenario.firstOrg ? "default" : "acme-clinic", plan_key: "team", seat_limit_override: 10, status: "active", billing_email: scenario.unbilled ? null : "bills@acme.test", grace_ends_at: null, trial_ends_at: null, plans: { key: "team", name: "Team", seat_limit: null, history_days: null, max_groups: null, max_upload_mb: 10, features: {} }, ...scenario.orgOwn }]);
  if (p === "/rest/v1/profiles") return reply(eq(world.users));
  if (p === "/rest/v1/groups") return reply(scenario.multi ? eq(world.groups) : world.groups);
  if (p === "/rest/v1/group_members") return reply([], 201);
  if (p === "/rest/v1/groups" && method === "POST") return reply([{ id: uid(21) }], 201);
  if (p === "/rest/v1/header_message") return reply([{ message: scenario.header ?? "", enabled: !!scenario.header }]);
  if (p === "/rest/v1/app_theme") return reply([{ theme_key: "default" }]);
  if (p === "/rest/v1/app_update") return reply(null, 204);
  if (p === "/rest/v1/quick_shouts") {
    const texts = ["Please come to my desk", ...(scenario.manyQuick ? ["Please come to Office 3", "Call Ext. 102", "Meeting in 5 minutes", "Lunch is here", "Please answer your phone"] : [])];
    return reply(texts.map((text, i) => ({ id: `q${i + 1}`, owner_id: ME, text, created_at: iso(999 - i) })));
  }
  if (p === "/rest/v1/rpc/report_app_version") return reply(null);
  if (p === "/auth/v1/user") return reply({ id: ME, user_metadata: {} });
  if (p === "/auth/v1/token") {
    if (scenario.badPassword || scenario.unpaid) return reply({ code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" }, 400);
    return reply({ access_token: "x.y.z", refresh_token: "r", token_type: "bearer", expires_in: 86400,
      expires_at: Math.floor(Date.now() / 1000) + 86400, user: { id: ME, aud: "authenticated", email: "riza@example.test", user_metadata: {} } });
  }
  if (p === "/rest/v1/feature_requests") {
    if (scenario.noRequests) return reply({ code: "PGRST205", message: "Could not find the table" }, 404);
    if (method === "POST") return reply(null, 201);
    if (method === "PATCH") { for (const r of eq(world.requests)) Object.assign(r, body); return reply(null, 204); }
    if (method === "DELETE") { const gone = eq(world.requests); world.requests = world.requests.filter((r) => !gone.includes(r)); return reply(null, 204); }
    return reply(eq(world.requests).slice().sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)));
  }
  const named = (n) => ({ ...n, sender: world.users.find((u) => u.id === n.sender_id), recipient: world.users.find((u) => u.id === n.recipient_id) });
  if (p === "/rest/v1/notifications") {
    if (method === "POST") {
      if (scenario.failSend) return reply({ message: "boom" }, 400);
      const rows = [].concat(body).map((r, i) => ({ id: `new${calls.length}-${i}`, status: "sent", created_at: new Date().toISOString(), delivered_at: null, acknowledged_at: null, ...r }));
      world.notes.push(...rows);
      return reply(rows, 201);
    }
    if (method === "PATCH") {
      for (const n of eq(world.notes)) Object.assign(n, body);
      return reply(null, 204);
    }
    let rows = eq(world.notes);
    // the audit search: only the message part of its or() filter is imitated
    const term = /message\.ilike\."\*(.*?)\*"/.exec(q.get("or") || "")?.[1];
    if (term) rows = rows.filter((r) => r.message.toLowerCase().includes(term.toLowerCase()));
    rows = rows.slice().sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    if ((q.get("order") || "").includes("desc")) rows.reverse();
    const from = Number(q.get("offset") || 0);
    return reply(rows.slice(from, from + Number(q.get("limit") || 1000)).map((n) => ((q.get("select") || "").includes("sender:") ? named(n) : n)));
  }
  return reply({ message: "unknown " + p }, 404);
}

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const wordmark = (ink) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="480" height="120" viewBox="0 0 480 120"><circle cx="60" cy="60" r="52" fill="#2563eb"/><path d="M38 60h44M60 38v44" stroke="#fff" stroke-width="14"/><text x="132" y="80" font-family="Segoe UI, sans-serif" font-size="56" font-weight="700" fill="${ink}">ACME CLINIC</text></svg>`);
const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".mp3": "audio/mpeg", ".svg": "image/svg+xml" };
const errors = [];
ws.onmessage = async (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id) {
    const w = waiting.get(m.id); waiting.delete(m.id);
    return m.error ? w.reject(new Error(`${w.method}: ${m.error.message}`)) : w.resolve(m.result);
  }
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "warning") {
    const text = m.params.args.map((a) => a.value ?? a.description).join(" ");
    if (text.includes("[Vue warn]")) errors.push(text);
  }
  if (m.method !== "Fetch.requestPaused") return;
  const { requestId, request } = m.params;
  busy++;
  const done = () => { busy--; };
  const url = new URL(request.url);
  const fulfill = (status, type, buf) => cdp("Fetch.fulfillRequest", { requestId, responseCode: status, responseHeaders: [{ name: "Content-Type", value: type }], body: buf.toString("base64") }).catch(() => {}).finally(done);
  if (url.host !== "mock.local") return cdp("Fetch.failRequest", { requestId, errorReason: "Failed" }).catch(() => {}).finally(done);
  // Chat photos: an upload is accepted (or refused, or slow), and every stored picture is one blank pixel.
  if (url.pathname.startsWith("/storage/")) {
    // A company logo is shown as a wordmark, so that screenshots show how one looks.
    if (request.method === "GET" && url.pathname.includes("/org-logos/")) return fulfill(200, "image/svg+xml", wordmark(url.pathname.includes("/dark-") ? "#f2f5f6" : "#0f2a43"));
    if (request.method !== "POST") return fulfill(200, "image/png", PIXEL);
    calls.push({ method: request.method, path: url.pathname, query: url.search });
    const answer = () => (scenario.failUpload
      ? fulfill(400, "application/json", Buffer.from('{"statusCode":"400","error":"x","message":"upload refused"}'))
      : fulfill(200, "application/json", Buffer.from('{"Key":"chat-images/x.webp"}')));
    if (!scenario.slowUpload) return answer();
    done(); // left hanging on purpose: nothing to wait for
    return setTimeout(() => { busy++; answer(); }, scenario.slowUpload);
  }
  if (url.pathname.startsWith("/rest/") || url.pathname.startsWith("/auth/") || url.pathname.startsWith("/functions/")) {
    if (scenario.offline) return cdp("Fetch.failRequest", { requestId, errorReason: "ConnectionFailed" }).catch(() => {}).finally(done);
    if (scenario.stall && url.pathname.startsWith(scenario.stall)) return done(); // never answered
    const body = request.postData ? JSON.parse(request.postData) : undefined;
    calls.push({ method: request.method, path: url.pathname, query: url.search, body });
    const r = api(request.method, url, request.headers, body);
    return fulfill(r.status, "application/json", Buffer.from(r.data === null || r.status === 204 ? "" : JSON.stringify(r.data)));
  }
  const file = join(dist, url.pathname === "/" ? "index.html" : url.pathname);
  if (!existsSync(file)) return fulfill(404, "text/plain", Buffer.from("no"));
  fulfill(200, TYPES[extname(file)] ?? "application/octet-stream", readFileSync(file));
};

await cdp("Page.enable");
await cdp("Runtime.enable");
await cdp("Fetch.enable", { patterns: [{ urlPattern: "*" }] });

// Runs in the page before the app: stored session, and a stand-in for the Realtime socket.
const boot = (o) => `(() => {
  // For pause(): nothing redrawn for a moment, nothing still sliding or fading.
  let changed = performance.now();
  new MutationObserver(() => { changed = performance.now(); }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  window.__quiet = () => performance.now() - changed > 100 && document.fonts.status === "loaded"
    && !document.getAnimations().some((a) => a.playState === "running" && a.effect?.getComputedTiming().endTime !== Infinity);
  // fast: the page's clock and timers run that many times faster, for what only happens after a long wait.
  if (${o.fast ?? 0}) {
    const k = ${o.fast ?? 0}, start = Date.now(), now = Date.now.bind(Date), later = window.setTimeout.bind(window), every = window.setInterval.bind(window);
    Date.now = () => start + (now() - start) * k;
    window.setTimeout = (f, ms, ...a) => later(f, (ms || 0) / k, ...a);
    window.setInterval = (f, ms, ...a) => every(f, (ms || 0) / k, ...a);
  }
  if (!sessionStorage.getItem("booted")) {
    sessionStorage.setItem("booted", "1");
    localStorage.clear();
    if (${!o.signedOut}) localStorage.setItem("sb-mock-auth-token", JSON.stringify({
      access_token: "x.y.z", refresh_token: "r", token_type: "bearer", expires_in: 86400,
      expires_at: Math.floor(Date.now() / 1000) + ${o.expired ? -600 : 86400},
      user: { id: "${ME}", aud: "authenticated", email: "riza@example.test", user_metadata: {} } }));
    if (${!o.whatsNew}) localStorage.setItem("oas-changelog-seen", "${VERSION}");
    if (${!!o.appearance}) localStorage.setItem("oas-appearance", "${o.appearance}");
    if (${!!o.shoutOpen}) localStorage.setItem("oas-shout-open", "1");
    // A profile left behind with no sign-in.
    if (${!!o.staleProfile}) localStorage.setItem("oas-cache:v3:profile", JSON.stringify({ id: "${ME}", full_name: "Riza Santos", role: "developer", department: "IT" }));
  }
  if (${!!o.vault} && !sessionStorage.getItem("vaulted")) {
    sessionStorage.setItem("vaulted", "1");
    localStorage.setItem("shout.rememberedEmail", "riza");
    localStorage.setItem("shout.savedLogin", "riza");
    localStorage.setItem("test-vault", JSON.stringify({ riza: "kept-by-windows" }));
  }
  const online = ${JSON.stringify([ME, ANA, BEN])};
  window.WebSocket = class {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen && this.onopen({}); }, 20); }
    send(raw) {
      if (typeof raw !== "string") return;
      const [joinRef, ref, topic, event, payload] = JSON.parse(raw);
      const push = (m) => setTimeout(() => this.onmessage && this.onmessage({ data: JSON.stringify(m) }), 10);
      if (event === "access_token") for (const s of window.__subs || []) if (s.topic === topic) s.token = payload.access_token;
      if (event === "presence") (window.__tracked ||= []).push(topic);
      if (event !== "phx_join" && event !== "heartbeat") return;
      const changes = (payload.config && payload.config.postgres_changes) || [];
      (window.__subs ||= []).push({ topic, changes, send: push, token: payload.access_token });
      push([joinRef, ref, topic, "phx_reply", { status: "ok", response: { postgres_changes: changes.map((c, i) => ({ ...c, id: i + 1 })) } }]);
      const present = (ids) => push([joinRef, null, topic, "presence_state", Object.fromEntries(ids.map((id) => [id, { metas: [{ phx_ref: id }] }]))]);
      if (topic.endsWith("office-presence")) present(online);
      // The developer's Dev tools also listen to each organization's own list.
      if (${!!o.multi} && topic.endsWith("office-presence:${ACME}")) present(${JSON.stringify([ANA, BEN])});
    }
    close() { this.readyState = 3; setTimeout(() => this.onclose && this.onclose({ code: 1000 }), 0); }
  };
  if (${!!o.alert || !!o.desktop}) {
    const label = ${!!o.alert} ? "alert" : "main";
    window.__tauriCalls = [];
    // Sounds are logged among the window calls, so their order can be checked.
    HTMLMediaElement.prototype.play = function () { window.__tauriCalls.push("sound " + this.src.split("/").pop()); return Promise.resolve(); };
    const win = window.__win = { width: 300, height: 300, maximized: false, resizable: false, min: null, listeners: {}, callbacks: {} };
    let next = 0;
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label }, currentWebview: { label, windowLabel: label } },
      transformCallback: (cb) => { win.callbacks[++next] = cb; return next; },
      invoke: async (cmd, args) => {
        window.__tauriCalls.push(cmd);
        const value = args && args.value !== undefined ? JSON.parse(JSON.stringify(args.value)) : undefined;
        const logical = value && value.Logical;
        switch (cmd) {
          // What is on screen at the moment the window is shown.
          // Windows Credential Manager, stood in for by the page's own storage.
          case "save_login": case "read_login": case "forget_login": {
            const vault = JSON.parse(localStorage.getItem("test-vault") || "{}");
            if (cmd === "read_login") return vault[args.username] ?? null;
            if (cmd === "save_login") vault[args.username] = args.password; else delete vault[args.username];
            localStorage.setItem("test-vault", JSON.stringify(vault));
            return null;
          }
          case "app_ready": window.__atReady = { header: !!document.querySelector("header"), form: !!document.querySelector("form"), boot: !!document.getElementById("boot"), width: win.width }; return null;
          case "plugin:updater|check": return ${!!o.update} ? { rid: 1, currentVersion: "${VERSION}", version: "9.9.9", rawJson: {} } : null;
          case "plugin:updater|download": return 2;
          case "plugin:app|bundle_type": return "${o.bundle ?? "nsis"}";
          case "plugin:window|set_size": win.width = logical.width; win.height = logical.height; return null;
          case "plugin:window|set_min_size": win.min = logical; return null;
          case "plugin:window|set_resizable": win.resizable = value; return null;
          case "plugin:window|maximize": win.maximized = true; return null;
          case "plugin:window|unmaximize": win.maximized = false; return null;
          case "plugin:window|is_maximized": return win.maximized;
          case "plugin:window|is_minimized": return false;
          case "plugin:window|scale_factor": return 1;
          case "plugin:window|inner_size": return { width: win.width, height: win.height };
          case "plugin:window|current_monitor": return { name: "m", scaleFactor: 1, position: { x: 0, y: 0 }, size: { width: 1920, height: 1080 }, workArea: { position: { x: 0, y: 0 }, size: JSON.parse(localStorage.getItem("test-area") || "null") || { width: 1920, height: 1040 } } };
          case "plugin:event|listen": win.listeners[args.event] = args.handler; return args.handler;
          default: return null;
        }
      },
    };
  }
})();`;

const js = async (expr) => {
  const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
// Waits for the screen to stop changing: never less than 150 ms, so that the app has started to react, and
// no longer than about twice `ms`.
async function pause(ms) {
  const until = Date.now() + ms * 2 + 200;
  await sleep(Math.min(ms, 150));
  do { await sleep(20); } while (Date.now() < until && (busy || !(await js("window.__quiet?.() ?? false").catch(() => false))));
}
let script;
async function open(o, w, h) {
  scenario = o; calls = []; world = makeWorld({ role: "developer", ...o });
  if (script) await cdp("Page.removeScriptToEvaluateOnNewDocument", { identifier: script });
  await cdp("Page.navigate", { url: "about:blank" });
  await cdp("Storage.clearDataForOrigin", { origin: "https://mock.local", storageTypes: "all" });
  script = (await cdp("Page.addScriptToEvaluateOnNewDocument", { source: boot(o) })).identifier;
  await cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await cdp("Page.navigate", { url: "https://mock.local/" });
  for (let i = 0; i < 400 && !(await js("!!document.querySelector('#app')?.firstElementChild").catch(() => false)); i++) await sleep(20);
  await pause(1200);
}
const shot = async (name) => writeFileSync(join(out, name + ".png"), Buffer.from((await cdp("Page.captureScreenshot")).data, "base64"));
const clickText = async (selector, text) => {
  const ok = await js(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.includes(${JSON.stringify(text)})); el && el.click(); return !!el; })()`);
  if (!ok) throw new Error(`nothing to click: ${selector} "${text}"`);
  await pause(400);
};
const type = async (selector, text) => {
  await js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await sleep(100);
};
const key = async (k) => {
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k });
  await pause(400);
};
const text = () => js("document.body.innerText");
let failed = 0;
const check = (name, ok) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${name}`); };
const windowsMode = (mode) => cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: mode }] });
const isDarkNow = () => js("document.documentElement.classList.contains('dark')");
// Every piece of text on screen against what is behind it: returns those below a contrast of 3 to 1.
const faint = () => js(`(() => {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (top, under) => under.map((v, i) => top[i] * top[3] + v * (1 - top[3]));
  const behind = (el) => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.backgroundImage.includes("linear-gradient")) return null;
      const c = rgba(s.backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] > 0.99) break;
    }
    return layers.reverse().reduce((base, layer) => over(layer, base), [255, 255, 255]);
  };
  const light = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const found = [];
  for (const el of document.querySelectorAll("body *")) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (!box.width || !box.height || style.visibility === "hidden" || el.closest("[role=tooltip], .sr-only, [aria-hidden=true], :disabled, .app-tab[aria-current]")) continue;
    let opacity = 1;
    for (let e = el; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
    if (opacity < 0.9) continue;
    const bg = behind(el);
    if (!bg) continue;
    const a = light(over(rgba(style.color), bg)), b = light(bg);
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (ratio < 4.5) found.push(ratio.toFixed(1) + " " + el.textContent.trim().slice(0, 30) + " [" + el.className + "]");
  }
  return found;
})()`);
const barriers = () => js(`(() => {
  const shown = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
  const out = [];
  for (const el of document.querySelectorAll('button, input:not([type=hidden]):not([type=file]), select, textarea, a[href], [role=separator][tabindex]')) {
    if (shown(el) && !(el.getAttribute("aria-label") || el.title || el.placeholder || el.textContent.trim() || (el.closest("label") && el.closest("label").textContent.trim()))) out.push("no name: " + el.outerHTML.slice(0, 120));
  }
  for (const el of document.querySelectorAll("body *")) {
    if (shown(el) && getComputedStyle(el).cursor === "pointer" && !el.closest('button, a[href], label, input, select, textarea, [tabindex]')) out.push("mouse only: " + el.outerHTML.slice(0, 120));
  }
  return out;
})()`);
const atBottom = () => js(`(() => { const el = [...document.querySelectorAll("[data-thread]")].find((e) => e.offsetParent && e.innerText.includes("Message number")); return !!el && el.scrollHeight - el.scrollTop - el.clientHeight < 40 && el.scrollHeight > el.clientHeight; })()`);
// A change pushed by the server over Realtime.
const push = (type, record) => js(`(() => {
  for (const s of window.__subs || []) {
    const ids = s.changes.map((c, i) => [c, i + 1]).filter(([c]) => c.table === "notifications" && (c.event === "*" || c.event === "${type}")).map(([, i]) => i);
    if (ids.length) s.send([null, null, s.topic, "postgres_changes", { ids, data: { type: "${type}", schema: "public", table: "notifications", record: ${JSON.stringify(record)}, old_record: {}, columns: [], commit_timestamp: new Date().toISOString() } }]);
  }
})()`);
const composer = 'input[aria-label="Message"]';
const asked = (fn, action) => calls.filter((c) => c.path === `/functions/v1/${fn}` && c.body.action === action);
const restart = async () => {
  await js("window.__old = 1");
  await cdp("Page.reload");
  for (let i = 0; i < 100 && !(await js("!window.__old && !!document.querySelector('header')").catch(() => false)); i++) await sleep(100);
  await pause(800);
};
const tauri = (cmd) => js(`window.__tauriCalls.filter((c) => c === ${JSON.stringify(cmd)}).length`);
const hasIn = (selector, words) => js(`[...document.querySelectorAll(${JSON.stringify(selector)})].some((e) => e.textContent.includes(${JSON.stringify(words)}))`);

// Each section starts the app afresh and stands on its own, so run.mjs can run them side by side, each in a
// browser of its own. A helper used by two sections belongs above, not inside one.
const suites = {
"sign-in": async () => {
  // sign-in
  await open({ signedOut: true, whatsNew: true }, 1040, 640);
  await shot("01-signin");
  check("sign-in page shows the form", (await text()).includes("Sign in") && await js("!!document.querySelector('form [aria-label=Password]')"));
  check("it offers joining with a code, and no way to create an organization yet", (await text()).includes("Join with a code") && !(await text()).includes("Create an organization"));
  check("beside a panel with the megaphone and the name", await js("(() => { const a = document.querySelector('.login-brand'); return !!a.querySelector('img[data-mark]')?.naturalWidth && a.textContent.includes('Shout') && a.getBoundingClientRect().left === 0 && a.getBoundingClientRect().width > 350 && a.getBoundingClientRect().height === innerHeight; })()"));
  check("with the cursor in the username box", await js("document.activeElement.autocomplete === 'username'"));
  check("the form is a card on a wire mesh, not the panel's pattern again", await js("(() => { const side = document.querySelector('.login-side'), s = side.getBoundingClientRect(), c = document.querySelector('form').getBoundingClientRect(); return getComputedStyle(side).backgroundImage === 'none' && getComputedStyle(side.querySelector('.mesh'), '::before').maskImage.includes('mesh.svg') && getComputedStyle(document.querySelector('.auth-card')).boxShadow !== 'none' && Math.abs((c.left + c.right) / 2 - (s.left + s.right) / 2) < 2 && c.width === 360; })()"));
  check("and the mesh tile loads", await js("new Promise((done) => { const i = new Image(); i.onload = () => done(i.width === 600); i.onerror = () => done(false); i.src = '/mesh.svg'; })"));
  const drift = () => js("getComputedStyle(document.querySelector('.mesh'), '::before').animationName");
  check("the mesh drifts", (await drift()) === "mesh-drift");
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  check("and holds still when Windows asks for less motion", (await drift()) === "none");
  await cdp("Emulation.setEmulatedMedia", { features: [] });
  check("which welcomes a first visit", await js("document.querySelector('form h1').textContent === 'Welcome to Shout'"));
  check("and the start-up screen out of the way", !(await js("!!document.getElementById('boot')")));
  check("What's new stays out of the sign-in window", !(await js("!!document.querySelector('[role=dialog]')")));
  await cdp("Emulation.setDeviceMetricsOverride", { width: 600, height: 560, deviceScaleFactor: 1, mobile: false });
  await pause(300);
  check("on a narrow screen the panel goes and the form stays whole", await js("(() => { const f = document.querySelector('form').getBoundingClientRect(); return getComputedStyle(document.querySelector('.login-brand')).display === 'none' && f.left >= 0 && f.right <= innerWidth && f.top >= 0 && f.bottom <= innerHeight; })()"));
  check("and the logo moves into the card", await js("document.querySelector('form img[data-mark]').getBoundingClientRect().height > 40"));
  await shot("01-signin-narrow");

  // pasting a screenshot (the clipboard is made up here: the real one is left alone)
  {
    // Resolves to true when the app took the paste for itself.
    const paste = (selector, words) => js(`(async () => {
      const c = document.createElement("canvas"); c.width = 2400; c.height = 1350;
      const g = c.getContext("2d"); g.fillStyle = "#2563eb"; g.fillRect(0, 0, 2400, 1350); g.fillStyle = "#ffffff"; g.font = "120px sans-serif"; g.fillText("Screenshot", 120, 240);
      const data = new DataTransfer();
      data.items.add(new File([await new Promise((r) => c.toBlob(r, "image/png"))], "image.png", { type: "image/png" }));
      if (${!!words}) data.setData("text/plain", "words");
      const e = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
      (${JSON.stringify(selector ?? null)} ? document.querySelector(${JSON.stringify(selector ?? null)}) : document.body).dispatchEvent(e);
      await new Promise((r) => setTimeout(r, 250));
      return e.defaultPrevented;
    })()`);
    const enter = async () => {
      await js(`document.querySelector('${composer}').focus()`);
      await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
      await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
      await sleep(900); // the picture is shrunk and sent with nothing changing on screen
    };
    const attached = () => js("!!document.querySelector('[data-attachment]')");
    const uploads = () => calls.filter((c) => c.method === "POST" && c.path.startsWith("/storage/")).length;
    const posted = () => calls.filter((c) => c.method === "POST" && c.path === "/rest/v1/notifications").map((c) => [].concat(c.body)[0]);
    const value = () => js(`document.querySelector('${composer}').value`);

    await open({}, 900, 639);
    await clickText("button", "Ana Cruz");
    await type(composer, "see this");
    check("a pasted screenshot is previewed", (await paste(composer)) && (await attached()));
    check("and nothing goes out yet", uploads() === 0 && posted().length === 0);
    await shot("61-paste-preview");
    await windowsMode("dark"); await sleep(200);
    await shot("62-paste-preview-dark");
    check("the preview reads well in dark mode", (await faint()).length === 0);
    await windowsMode("light"); await sleep(200);
    await clickText("button", "Ben Reyes");
    check("a screenshot does not follow you to another chat", !(await attached()));
    await clickText("button", "Ana Cruz");
    check("it is still there on return", await attached());
    await key("Escape");
    check("Escape removes it", !(await attached()));
    check("copied text that carries a picture pastes as text", !(await paste(composer, true)) && !(await attached()));
    check("a paste into the search box is left alone", !(await paste('input[placeholder^="Search"]')) && !(await attached()));
    check("a paste with the cursor nowhere goes to the open chat", (await paste()) && (await attached()));
    await enter();
    const sent = posted();
    check("Enter sends the screenshot once, at readable size", uploads() === 1 && sent.length === 1 && /\/chat-images\/.*#1920x1080\n/.test(sent[0].message));
    check("the typed words go with it, and the box is cleared", !(await attached()) && /#1920x1080\nsee this$/.test(sent[0].message) && (await value()) === "");
    const bubble = () => js(`(() => { const img = [...document.querySelectorAll('[data-thread] img[alt="Image"]')].pop(); return img.closest(".rounded-2xl").innerText; })()`);
    check("they show in the same bubble as the picture", (await bubble()).includes("see this") && (await js("document.querySelector('[data-chat] .truncate') && document.body.innerText.includes('Photo: see this')")));
    const photo = () => js(`(() => {
      const img = [...document.querySelectorAll('[data-thread] img[alt="Image"]')].pop();
      const box = img.parentElement, time = box.nextElementSibling;
      return { pictures: document.querySelectorAll('[data-thread] img[alt="Image"]').length, src: img.src.slice(0, 5), gap: time.getBoundingClientRect().top - box.getBoundingClientRect().bottom };
    })()`);
    const sentPhoto = await photo();
    check("a sent picture shows once, with no placeholder left behind", sentPhoto.pictures === 1 && !(await text()).includes("Uploading"));
    check("it is shown from memory, not downloaded again", sentPhoto.src === "blob:");
    check("the time has room under the picture", sentPhoto.gap >= 6);
    check("a run has one tail, and the rest are stacked under it", await js(`(() => {
      const all = [...document.querySelectorAll('[data-thread] .rounded-2xl')].map((b) => { const s = getComputedStyle(b); return { tail: !!b.querySelector('[data-tail]'), top: parseFloat(b.classList.contains("bg-bubble") ? s.borderTopLeftRadius : s.borderTopRightRadius) }; });
      return all.some((b) => b.tail) && all.some((b) => !b.tail) && all.every((b) => (b.tail ? b.top === 0 : b.top > 0 && b.top < 10));
    })()`));
    check("every tail overlaps its bubble, so no seam shows", await js(`(() => {
      const tails = [...document.querySelectorAll('[data-thread] [data-tail]')].filter((t) => t.offsetParent);
      return tails.length > 0 && tails.every((t) => { const a = t.getBoundingClientRect(), b = t.parentElement.getBoundingClientRect(); return Math.min(a.right, b.right) - Math.max(a.left, b.left) >= 0.9; });
    })()`));
    check("the frame above the picture matches the sides", await js(`(() => { const box = [...document.querySelectorAll('[data-thread] img[alt="Image"]')].pop().parentElement; const bubble = box.closest(".rounded-2xl").getBoundingClientRect(), r = box.getBoundingClientRect(); return Math.abs((r.top - bubble.top) - (r.left - bubble.left)) <= 1; })()`));
    await shot("67-photo-sent");

    scenario.failUpload = true;
    await paste(composer); await type(composer, "with words"); await enter();
    check("a failed upload keeps the screenshot to try again", (await attached()) && (await text()).includes("upload refused") && posted().length === 1);
    scenario.failUpload = false; scenario.failSend = true;
    await enter();
    check("so does a failed send", (await attached()) && (await text()).includes("Failed: boom"));
    check("and no placeholder stays after it", !(await text()).includes("Uploading"));
    check("the words come back to the box too", (await value()) === "with words");
    scenario.failSend = false; scenario.slowUpload = 1500;
    const before = posted().length;
    await enter();
    await clickText("button", "Ben Reyes");
    check("the uploading picture is not shown in another chat", !(await text()).includes("Uploading"));
    await sleep(1500);
    check("switching chats during an upload does not change who gets it", posted().length === before + 1 && posted()[before].recipient_id === ANA && posted()[before].message.endsWith("\nwith words"));
    scenario.slowUpload = 0;

    // the photo button stages the picture the same way
    await clickText("button", "Ana Cruz");
    const choose = () => js(`(async () => {
      const c = document.createElement("canvas"); c.width = 1600; c.height = 1200;
      const g = c.getContext("2d"); g.fillStyle = "#15803d"; g.fillRect(0, 0, 1600, 1200);
      const data = new DataTransfer();
      data.items.add(new File([await new Promise((r) => c.toBlob(r, "image/png"))], "photo.png", { type: "image/png" }));
      const input = document.querySelector('input[type=file][accept="image/*"]');
      input.files = data.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 250));
    })()`);
    const sofar = posted().length;
    await choose();
    check("a chosen photo waits for Enter too", (await attached()) && posted().length === sofar);
    await type(composer, "a".repeat(100));
    await enter();
    check("it sends with its words, at photo size", posted().length === sofar + 1 && posted()[sofar].message.endsWith("#1280x960\n" + "a".repeat(100)));
    await shot("70-photo-with-words");
    await choose(); await enter();
    check("or on its own", posted().length === sofar + 2 && /#1280x960$/.test(posted()[sofar + 1].message));

    await clickText("button", "Cara Lim");
    await paste();
    check("an offline person gets the reason, not a preview", !(await attached()) && (await text()).includes("Offline. Shouts reach online people only."));
    await clickText("button", "Ana Cruz");
    await clickText("button", "Manage");
    check("the Manage screen leaves pasting alone", !(await paste()));
    await clickText("button", "People");
    check("and pasting works again on return", (await paste()) && (await attached()));
  }

  // the logo on the welcome pane, its megaphone in empty chats
  {
    const mark = () => js("!!document.querySelector('[data-empty] svg[data-megaphone]')");
    const logo = () => js("!!document.querySelector('[data-empty] img[data-mark]')?.naturalWidth");
    await open({}, 900, 639);
    check("the welcome pane shows the logo", await logo());
    await shot("71-welcome-mark");
    await windowsMode("dark"); await sleep(200);
    await shot("72-welcome-mark-dark");
    await windowsMode("light"); await sleep(200);
    await clickText("button", "Cara Lim");
    check("an empty chat shows its megaphone", await mark());
  }

  // the banner sits in the middle of the window, whoever is signed in and however long it is
  {
    const place = () => js(`(() => {
      const pill = document.querySelector('header .notice-pill').getBoundingClientRect();
      const sides = [...document.querySelector('header').children].filter((c) => c.tagName === "DIV");
      const start = sides[0], end = sides.at(-1); // the middle ones hold the banner and the logo
      return { off: Math.abs((pill.left + pill.right) / 2 - innerWidth / 2), clear: pill.left >= start.getBoundingClientRect().right && pill.right <= end.getBoundingClientRect().left };
    })()`);
    const long = "Fire drill this afternoon at three: please leave by the back stairs and gather at the parking lot";
    for (const [who, role, width] of [["developer", "developer", 1040], ["admin", "admin", 900], ["sender", "sender", 900]]) {
      for (const [size, header] of [["short", "Try dark mode >>>"], ["long", long]]) {
        await open({ role, header }, width, 639);
        const at = await place();
        check(`a ${size} banner is centred and clear of the sides for a ${who}`, at.off <= 1 && at.clear);
      }
    }
    await open({ header: "Try dark mode >>>" }, 900, 639);
    check("the banner carries the megaphone", await js("!!document.querySelector('header .notice-icon svg[data-megaphone]')"));
    await shot("68-banner-centred");
    await open({ role: "receiver", header: long }, 1040, 639);
    const theirs = await place();
    check("and for a receiver", theirs.off <= 1 && theirs.clear);
    await shot("69-banner-receiver");
  }

  // suggesting a feature, and reading what was suggested
  {
    const sentRequests = () => calls.filter((c) => c.method === "POST" && c.path === "/rest/v1/feature_requests");
    const reads = () => calls.filter((c) => c.method === "GET" && c.path === "/rest/v1/feature_requests").length;
    const openForm = async () => { await js(`document.querySelector('header [aria-label="Suggest a feature"]').click()`); await pause(400); };
    const sendDisabled = () => js(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === "Send").disabled`);

    await open({ role: "receiver" }, 450, 620);
    check("the button sits left of light and dark", await js(`document.querySelector('header [aria-label="Dark mode"]').previousElementSibling.getAttribute("aria-label") === "Suggest a feature"`));
    await openForm();
    check("a receiver can suggest a feature, with the cursor in the box", await js("document.activeElement.id === 'feature-text'"));
    check("an empty request cannot be sent", await sendDisabled());
    await type("#feature-text", "A louder sound please");
    await shot("63-request-form");
    await key("Escape");
    await openForm();
    check("closing by accident keeps the text", (await js("document.querySelector('#feature-text').value")) === "A louder sound please");
    await clickText("[role=dialog] button", "Send");
    check("it is sent once with the app version", sentRequests().length === 1 && sentRequests()[0].body.message === "A louder sound please" && sentRequests()[0].body.app_version === VERSION);
    check("and says thanks without reading anything back", (await text()).includes("Thanks, your request was sent.") && reads() === 0);
    await shot("64-request-sent");
    await clickText("[role=dialog] button", "Done");
    scenario.noRequests = true;
    await openForm();
    await type("#feature-text", "Another one");
    await clickText("[role=dialog] button", "Send");
    check("before the database script is run it says so and keeps the text", (await text()).includes("aren't set up yet") && (await js("document.querySelector('#feature-text').value")) === "Another one");
    scenario.noRequests = false;

    await open({}, 1040, 619);
    await clickText("button", "Manage");
    await clickText("aside button", "Dev");
    check("requests are not read until that tool is opened", reads() === 0);
    await clickText("[role=tab]", "Requests");
    const rows = () => js("[...document.querySelectorAll('[data-request]')].map((r) => r.innerText)");
    const first = await rows();
    check("open requests are listed newest first with names", first.length === 2 && first[0].includes("Ana Cruz") && first[1].includes("Ben Reyes"));
    await shot("65-dev-requests");
    await windowsMode("dark"); await sleep(200);
    await shot("66-dev-requests-dark");
    check("the list reads well in dark mode", (await faint()).length === 0);
    await windowsMode("light"); await sleep(200);
    await clickText("[data-request] button", "Mark done");
    check("marking done takes it off the list", (await rows()).length === 1 && calls.filter((c) => c.method === "PATCH" && c.path === "/rest/v1/feature_requests").length === 1);
    await clickText(".console label", "Show done");
    check("done ones can be shown again", (await rows()).length === 3);
    const deletes = () => calls.filter((c) => c.method === "DELETE" && c.path === "/rest/v1/feature_requests").length;
    await js("document.querySelector('[data-request] [title=Delete]').click()"); await pause(400);
    check("delete asks first", deletes() === 0 && await js("!!document.querySelector('[role=dialog]')"));
    await clickText("[role=dialog] button", "Delete");
    check("then deletes", deletes() === 1 && (await rows()).length === 2);
  }
},
"chat-and-admin": async () => {
  // sender chat (developer account)
  await open({}, 900, 639);
  await clickText("button", "Ana Cruz");
  await shot("02-chat");
  check("a photo that cannot load falls back to initials", await js(`![...document.images].some((i) => i.src.endsWith("gone.png")) && !!document.querySelector('[aria-label="Ben Reyes"] svg')`));
  check("chat opens at the newest message", await atBottom());
  await type(composer, "for Ana only");
  await clickText("button", "Ben Reyes");
  check("a draft does not follow you to another chat", (await js(`document.querySelector('${composer}').value`)) === "");
  await clickText("button", "Ana Cruz");
  check("the draft is still there on return", (await js(`document.querySelector('${composer}').value`)) === "for Ana only");
  scenario.failSend = true;
  await js(`document.querySelector('${composer}').form.requestSubmit()`); await pause(500);
  check("a failed send gives the text back", (await js(`document.querySelector('${composer}').value`)) === "for Ana only");
  check("and says why", (await text()).includes("Failed: boom"));
  await shot("03-send-failed");
  scenario.failSend = false;
  await type(composer, "Freshly sent one");
  await js(`document.querySelector('${composer}').form.requestSubmit()`); await pause(700);
  check("sent text clears the box", (await js(`document.querySelector('${composer}').value`)) === "");
  check("new message is scrolled into view past the 30 cap", await atBottom() && (await text()).includes("Freshly sent one"));
  await clickText("button", "Load earlier messages");
  check("Load earlier shows older messages", /Message number 2\b/.test(await text()));

  // admin screens
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1040, height: 639, deviceScaleFactor: 1, mobile: false });
  await clickText("header button", "Manage");
  await shot("04-users");
  check("own role cannot be changed", await js(`[...document.querySelectorAll('tbody tr')].find((r) => r.innerText.includes('riza@')).querySelector('[role=combobox]').disabled`));
  check("search sits in the section, not the side menu, and there is no # column", await js(`!document.querySelector('aside input') && !!document.querySelector('input[placeholder="Search people"]') && ![...document.querySelectorAll('th')].some((h) => h.textContent.trim() === '#')`));
  const patches = () => calls.filter((c) => c.method === "PATCH" && c.path === "/rest/v1/profiles");
  await js(`(() => { const i = [...document.querySelectorAll('input[aria-label="Department"]')][1]; i.value = "Reception"; i.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await pause(500);
  check("a department edit still saves", patches().length === 1 && patches()[0].body.department === "Reception");
  await clickText("button", "Offline");
  check("the Offline filter narrows the list", await js(`document.querySelectorAll('tbody tr').length === 1`));
  check("the table heading keeps its line while scrolling", await js("getComputedStyle(document.querySelector('thead.sticky th')).boxShadow !== 'none'"));
  await clickText('[role=group] button', "All");
  await clickText("aside button", "Groups");
  await shot("05-groups");
  const before = calls.length;
  await clickText("label", "Cara Lim");
  check("member tick updates the count at once", await js(`[...document.querySelectorAll('button')].some((b) => /Front Desk\\s*4/.test(b.textContent))`));
  check("a tick costs one write, no refetch", calls.slice(before).length === 1 && calls[before].method === "POST");
  await clickText("aside button", "Audit log");
  await pause(500);
  await shot("06-audit");
  const searches = () => calls.filter((c) => c.path === "/rest/v1/notifications" && decodeURIComponent(c.query).includes("ilike")).length;
  await type('input[placeholder^="Search messages"]', "number");
  check("typing alone does not search", searches() === 0);
  await clickText('button[type="submit"]', "Search");
  check("the Search button does", searches() === 1);
  check("Load more is always in view", await js(`[...document.querySelectorAll('button')].some((b) => b.textContent.includes("Load 100 more") && b.offsetParent)`));
  await clickText("aside button", "Dev");
  await shot("07-dev");
  await clickText("header button", "People");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 900, height: 639, deviceScaleFactor: 1, mobile: false });
  await pause(300);
  check("chat is still at the newest message after switching tabs", await atBottom());

  // one search box design everywhere
  await open({}, 1040, 639);
  const boxes = () => js(`[...document.querySelectorAll('input[placeholder^="Search"]')].filter((i) => i.offsetParent).map((i) => { const r = i.getBoundingClientRect(); let col = i.parentElement; while (col.getBoundingClientRect().width < 285) col = col.parentElement; return [Math.round(r.height), Math.round(r.right - col.getBoundingClientRect().left)].join("x"); })`);
  const found = [...await boxes()];
  await clickText("header button", "Manage");
  found.push(...await boxes());
  await shot("27-search-users");
  await clickText("aside button", "Groups");
  found.push(...await boxes());
  await shot("28-search-groups");
  await clickText("aside button", "Audit log");
  await pause(500);
  found.push(...await boxes());
  await shot("29-search-audit");
  await type('input[placeholder^="Search messages"]', "number");
  await shot("30-search-audit-typed");
  check(`search boxes match on every screen (${[...new Set(found)].join(", ")})`, found.length === 5 && new Set(found).size === 1);

  // the developer console
  await open({}, 1040, 639);
  world.users.find((u) => u.id === CARA).full_name = "Cara Lim Delos Santos Villanueva";
  await clickText("header button", "Manage");
  const writes = (table, method = "PATCH") => calls.filter((c) => c.method === method && c.path === `/rest/v1/${table}`).length;
  const opened = calls.length;
  await clickText("aside button", "Dev");
  check("opening the Dev panel asks the server for nothing", calls.length === opened);
  await shot("35-dev-releases");
  check("long names are shown in full", await js(`[...document.querySelectorAll('.console tbody td:first-child')].every((td) => td.scrollWidth <= td.clientWidth)`));
  check("outdated builds are listed first", await js(`document.querySelector('.console tbody tr').textContent.includes("Cara Lim")`));
  await clickText(".console button", "Outdated 1");
  check("the Outdated filter narrows the table", await js(`document.querySelectorAll('.console tbody tr').length === 1`));
  await clickText(".console button", "Push update");
  check("Push update asks first", writes("app_update") === 0 && await js("!!document.querySelector('[role=dialog]')"));
  await clickText("[role=dialog] button", "Push");
  check("and pushes once after that", writes("app_update") === 1 && (await text()).includes("Pushed to open apps"));
  await clickText("[role=tab]", "Broadcast");
  await type("#header-message", "Server maintenance at 6 PM");
  await js(`document.querySelector('.console [role=switch]').click()`);
  await clickText(".console button", "Save");
  check("the header message saves once and shows at once", writes("header_message") === 1 && (await js("document.querySelector('header').textContent")).includes("Server maintenance at 6 PM"));
  await shot("36-dev-broadcast");
  await js(`document.querySelector('.console input[value=christmas]').click()`); await sleep(200);
  await clickText(".console button", "Apply");
  check("a theme applies with one write, at once", writes("app_theme") === 1 && (await js("document.documentElement.dataset.theme")) === "christmas");
  check("the seasonal header shows its gradient", await js("getComputedStyle(document.querySelector('header')).backgroundImage.startsWith('linear-gradient')"));
  await clickText("[role=tab]", "Test");
  await clickText(".console button", "Long link");
  check("presets can go past the plain limit when they are links", await js("document.querySelector('#test-text').value.length > 250"));
  await clickText(".console button", "Send test shout");
  check("the test shout sends once and says how long it took", writes("notifications", "POST") === 1 && /sent to Riza Santos in \d+ ms/.test(await text()));
  await shot("37-dev-test");
  await clickText("aside button", "Users");
  await clickText("aside button", "Dev");
  check("the panel reopens on the tool last used", (await js("document.querySelector('[role=tab][aria-selected=true]').textContent")) === "Test");
  await js("document.querySelector('#dev-tab-test').focus()");
  await key("ArrowRight");
  check("arrow keys move between tools", (await js("document.activeElement.textContent")) === "Connection");

  // the log under the tools
  const log = () => js("document.querySelector('[data-log]').innerText");
  check("the log lists requests with their status", /PATCH\s+rest\/v1\/header_message[\s\S]*?204|PATCH\s+rest\/v1\/header_message[\s\S]*?200/.test(await log()));
  check("without any query text", !/[?=]/.test(await log()));
  await js(`console.warn("Sample warning", { message: "with a reason", secret: "row data" }, { secret: "row data" })`);
  await pause(300);
  check("warnings are listed, without object contents", (await log()).includes("Sample warning with a reason") && !(await log()).includes("row data"));
  await clickText("[role=tab]", "Test");
  scenario.failSend = true;
  await clickText(".console button", "Send test shout");
  scenario.failSend = false;
  await clickText('[aria-label="Activity log"] button', "errors");
  check("a failed request shows under Errors", /POST\s+rest\/v1\/notifications[\s\S]*?400/.test(await log()) && !(await log()).includes("header_message"));
  await shot("40-dev-log-errors");
  await clickText('[aria-label="Activity log"] button', "all");
  await clickText('[aria-label="Activity log"] button', "Hide");
  check("the log can be put away", !(await js("!!document.querySelector('[data-log]')")));
  await clickText('[aria-label="Activity log"] button', "Show");
  await clickText('[aria-label="Activity log"] button', "Clear");
  check("and cleared", (await log()).includes("Nothing to show"));

  await clickText("[role=tab]", "Connection");
  await shot("38-dev-connection");
  const panel = () => js("document.querySelector('[role=tabpanel]').innerText");
  check("Connection shows the live channels", (await panel()).includes("app-theme") && (await panel()).includes("joined") && (await panel()).includes("Ana Cruz"));
  await clickText("[role=tab]", "Device");
  await shot("39-dev-device");
  check("Device shows the version and what is saved", (await panel()).includes(VERSION) && (await panel()).includes("directory:people"));
  await clickText(".console button", "Check for update");
  check("update check explains itself in a browser", (await panel()).includes("only checked in the desktop app"));
  await clickText(".console button", "Clear saved data");
  check("clearing asks first", await js("!!document.querySelector('[role=dialog]')"));
  await js("window.__old = 1");
  await clickText("[role=dialog] button", "Clear and restart");
  for (let i = 0; i < 100 && !(await js("!window.__old && !!document.querySelector('header')").catch(() => false)); i++) await sleep(100);
  check("it restarts the app, still signed in", await js("!window.__old && !!localStorage.getItem('sb-mock-auth-token') && !!document.querySelector('header [title=\"Account menu\"]')"));
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await clickText("header button", "Manage");
  await clickText("aside button", "Dev");
  await clickText("[role=tab]", "Releases");
  await shot("41-dev-large");
},
"menu-and-connection": async () => {
  // the side menu collapses, and the chat list can be resized
  await open({}, 1040, 639);
  const mouse = (type, x, y, more = {}) => cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", ...more });
  const centre = (selector) => js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  const menuWidth = () => js("Math.round(document.querySelector('aside').getBoundingClientRect().width)");
  await clickText("header button", "Manage");
  await js("localStorage.removeItem('oas-menu')");
  await restart();
  await clickText("header button", "Manage");
  check("the menu starts as icons", (await menuWidth()) === 63);
  await js(`document.querySelector('[aria-label="Expand menu"]').click()`); await pause(400);
  check("it opens to show the names", (await menuWidth()) === 225);
  await js(`document.querySelector('[aria-label="Collapse menu"]').click()`); await pause(400);
  check("the menu collapses to icons", (await menuWidth()) === 63);
  check("the icons are larger, with nothing behind them", await js(`[...document.querySelectorAll('aside button')].every((b) => getComputedStyle(b).backgroundColor === 'rgba(0, 0, 0, 0)' && b.querySelector('svg').getBoundingClientRect().width > 20)`));
  await mouse("mouseMoved", ...(await centre("aside nav button:nth-child(2)")), { button: "none" });
  await pause(400);
  check("hovering an icon names it", await js(`(() => { const t = document.querySelector('aside nav button:nth-child(2) [role=tooltip]'); return getComputedStyle(t).opacity === "1" && t.textContent.trim() === "Groups · 1"; })()`));
  await shot("42-menu-collapsed");
  await restart();
  await clickText("header button", "Manage");
  check("and stays collapsed after a restart", (await menuWidth()) === 63);
  await js(`document.querySelector('[aria-label="Expand menu"]').click()`); await pause(300);
  check("and expands again", (await menuWidth()) === 225);

  await clickText("header button", "People");
  const EDGE_HANDLE = '[aria-label="Resize the list"]';
  const listWidth = () => js(`Math.round(document.querySelector('${EDGE_HANDLE}').parentElement.getBoundingClientRect().width)`);
  const drag = async (by) => {
    const [x, y] = await centre(EDGE_HANDLE);
    await mouse("mouseMoved", x, y, { button: "none" });
    await mouse("mousePressed", x, y, { clickCount: 1, buttons: 1 });
    await mouse("mouseMoved", x + by, y, { buttons: 1 });
    await mouse("mouseReleased", x + by, y, { clickCount: 1 });
    await pause(700); // longer than a double-click, so two drags do not count as one
  };
  check("the chat list starts at its usual width", (await listWidth()) === 290);
  await drag(60);
  check("dragging its edge widens it", (await listWidth()) === 350);
  await shot("43-list-wide");
  await drag(400);
  check("no wider than 400", (await listWidth()) === 400);
  await drag(-400);
  check("and no narrower than 230", (await listWidth()) === 230);
  const [hx, hy] = await centre(EDGE_HANDLE);
  for (const clickCount of [1, 2]) {
    await mouse("mousePressed", hx, hy, { clickCount, buttons: 1 });
    await mouse("mouseReleased", hx, hy, { clickCount });
  }
  await pause(300);
  check("a double-click goes back to the usual width", (await listWidth()) === 290);
  await js(`document.querySelector('${EDGE_HANDLE}').focus()`);
  await key("ArrowRight");
  check("the arrow keys move it", (await listWidth()) === 306);
  await restart();
  check("and the width is remembered", (await listWidth()) === 306);

  // Every live connection has to be joined as the signed-in user. Joined as nobody, row security sends it
  // nothing and says nothing about it, so shouts only turn up with the backup check minutes later.
  const nobody = () => js(`(window.__subs || []).filter((s) => s.changes.length && s.token !== "x.y.z").map((s) => s.topic.replace("realtime:", "")).join(", ")`);
  const joinedAs = async (who) => { const bad = await nobody(); check(`${who} listens as the signed-in user${bad ? " (not: " + bad + ")" : ""}`, !bad && await js("(window.__subs || []).some((s) => s.changes.length)")); };
  // Checked after a restart: that is the everyday start, with the profile already saved on the computer.
  const again = async () => {
    await js("window.__old = 1");
    await cdp("Page.reload");
    for (let i = 0; i < 100 && !(await js("!window.__old && (window.__subs || []).some((s) => s.changes.length)").catch(() => false)); i++) await sleep(100);
    await sleep(1200);
  };
  await open({ pending: true, alert: true }, 520, 400);
  await again();
  await joinedAs("the popup");
  await open({}, 900, 639);
  await again();
  await clickText("button", "Ana Cruz");
  await clickText("header button", "Manage");
  await pause(600);
  await joinedAs("the main window");
  await open({ role: "receiver" }, 450, 679);
  await again();
  await joinedAs("the receiver window");

  // sign-in: show the password, and a spinner while signing in
  await open({ signedOut: true, stall: "/auth/v1/token" }, 1040, 640);
  const passwordType = () => js("document.querySelector('[aria-label=Password]').type");
  check("the password is hidden to start with", (await passwordType()) === "password");
  await js(`document.querySelector('[aria-label="Show password"]').click()`); await sleep(100);
  check("and can be shown", (await passwordType()) === "text");
  await js(`document.querySelector('[aria-label="Hide password"]').click()`); await sleep(100);
  check("and hidden again", (await passwordType()) === "password");
  await type('input[autocomplete="username"]', "riza@example.test");
  await type('[aria-label="Password"]', "secret");
  await js("document.querySelector('form').requestSubmit()"); await pause(300);
  check("signing in shows a spinner", await js("(() => { const b = document.querySelector('form button[aria-busy]'); return !!b && b.disabled && !!b.querySelector('.animate-spin') && b.textContent.includes('Signing in'); })()"));
  check("and the form still fits the window", await js("document.querySelector('form').getBoundingClientRect().bottom <= 640"));
  await shot("50-signing-in");

  await open({ signedOut: true, badPassword: true }, 1040, 640);
  await type('input[autocomplete="username"]', "riza@example.test");
  await type('[aria-label="Password"]', "wrong");
  await js("document.querySelector('form').requestSubmit()"); await pause(600);
  check("a wrong password is explained under the form", await js("document.querySelector('form [role=alert]')?.textContent === 'Wrong username or password.'"));
  check("and is selected, ready to type again", await js("(() => { const i = document.querySelector('[aria-label=Password]'); return document.activeElement === i && i.selectionStart === 0 && i.selectionEnd === i.value.length; })()"));
  await shot("50-wrong-password");
  await type('[aria-label="Password"]', "w");
  check("typing clears the message", !(await js("!!document.querySelector('form [role=alert]')")));
  const capsKey = (on) => js(`document.querySelector('[aria-label=Password]').dispatchEvent(new KeyboardEvent("keydown", { key: "a", modifierCapsLock: ${on}, bubbles: true }))`);
  await capsKey(true); await sleep(100);
  check("Caps Lock is pointed out", await js("!!document.querySelector('[data-caps]')"));
  await capsKey(false); await sleep(100);
  check("until it is off", !(await js("!!document.querySelector('[data-caps]')")));

  // the two screens cross over each other, both ways
  const watchCrossing = (act) => js(`(() => {
    const seen = window.__seen = { crossed: false, idle: false };
    ${act};
    new MutationObserver(() => {
      const login = document.querySelector('.login-screen'), app = document.querySelector('.app-screen');
      if (login && app && /screen-(enter|leave)-active/.test(login.className) && /screen-(enter|leave)-active/.test(app.className)) seen.crossed = true;
      const button = login && login.querySelector('form button[aria-busy]');
      if (login && !app && !button) seen.idle = true;
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  })()`);
  await open({ signedOut: true }, 1040, 640);
  await type('input[autocomplete="username"]', "riza@example.test");
  await type('[aria-label="Password"]', "secret");
  await watchCrossing("document.querySelector('form').requestSubmit()");
  await sleep(1800);
  check("signing in keeps the button busy until the app is there", await js("!window.__seen.idle && !!document.querySelector('header [title=\"Account menu\"]')"));
  check("the sign-in page slides away as the app comes in", await js("window.__seen.crossed"));
  check("and is gone afterwards", !(await js("!!document.querySelector('.login-screen')")));
  await js(`document.querySelector('[title="Account menu"]').click()`); await pause(300);
  await watchCrossing(`[...document.querySelectorAll('[role=menuitem]')].find((e) => e.textContent.includes('Sign out')).click()`);
  await sleep(1800);
  check("and welcomes them back", await js("document.querySelector('form h1').textContent === 'Welcome back'"));
  check("signing out runs it the other way", await js("window.__seen.crossed && !document.querySelector('.app-screen') && !!document.querySelector('.login-screen form')"));
},
"looks": async () => {
  // first start with nothing saved: placeholders while loading, not "nothing here"
  const loading = () => js("document.querySelectorAll('[role=status][aria-label=Loading]').length");
  await open({ stall: "/rest/v1/profiles" }, 900, 639);
  check("with nothing saved the start-up screen waits for the profile", await js("(() => { const b = document.getElementById('boot'); return !!b && !b.classList.contains('gone') && !!b.querySelector('svg'); })()"));
  await shot("51-starting");
  await open({ stall: "/rest/v1/groups" }, 900, 639);
  check("placeholders while the chat list is on its way", (await loading()) > 0 && !(await text()).includes("No chats"));
  await shot("51-loading");

  // one look for "nothing here"
  await open({}, 900, 639);
  const empty = () => js("[...document.querySelectorAll('[data-empty]')].filter((e) => e.offsetParent).map((e) => e.innerText.split('\\n')[0].trim()).join(' | ')");
  await type('input[placeholder="Search chats"]', "zzzz");
  check(`an empty search says so (${await empty()})`, (await empty()).includes("No chats match"));
  await shot("52-empty-search");
  await type('input[placeholder="Search chats"]', "");
  await clickText("header button", "Manage");
  await type('input[placeholder="Search people"]', "zzzz");
  check("the people table too", (await empty()).includes("No people found"));

  // the profile dialog
  await js(`document.querySelector('[title="Account menu"]').click()`); await pause(300);
  await clickText("[role=menuitem]", "Edit profile");
  check("the profile dialog starts on its main button", await js("document.activeElement.textContent.includes('photo')"));
  await js(`document.querySelector('[role=dialog] [aria-label="Close"]').click()`); await pause(400);
  check("and has a close button", !(await js("!!document.querySelector('[role=dialog]')")));

  // reduce motion (Windows setting) stops the sliding and fading
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  check("reduce motion: the tabs no longer slide", await js("parseFloat(getComputedStyle(document.querySelector('.app-tab-slider')).transitionDuration) < 0.01"));
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });

  // dates from an earlier year are written in full
  await open({}, 1040, 639);
  world.notes.push({ id: "n-old", sender_id: CARA, recipient_id: BEN, message: "From long ago", status: "acknowledged", batch_id: "b-old", group_id: null, created_at: "2024-01-05T09:00:00Z", delivered_at: "2024-01-05T09:00:00Z", acknowledged_at: "2024-01-05T09:01:00Z" });
  await clickText("header button", "Manage");
  await clickText("aside button", "Audit log");
  await pause(800);
  const dated = () => js("document.querySelector('#app-main').innerText");
  await clickText('[aria-label="View"] button', "chats");
  check("an earlier year is written in full in the chats view", (await dated()).includes("Jan 5, 2024"));
  await clickText('[aria-label="View"] button', "table");
  await type('input[placeholder^="Search messages"]', "long ago"); // the oldest entry is not on the first page
  await clickText('button[type="submit"]', "Search");
  await pause(700);
  check("and in the table", (await dated()).includes("Jan 5, 2024"));

  // the frame: one slim bar, no footer, What's new in the account menu
  await open({}, 900, 639);
  check("the top bar is slim and there is no footer", await js("Math.abs(document.querySelector('header').getBoundingClientRect().height - 49.5) < 1 && !document.querySelector('footer')"));
  const tabs = () => js(`(() => {
    const [a, b] = [...document.querySelectorAll('.app-tab')];
    const shape = (el) => { const s = getComputedStyle(el), f = getComputedStyle(el, '::before'), g = getComputedStyle(el, '::after'); return [s.borderTopLeftRadius, s.height, f.width, g.width].join(); };
    const slider = document.querySelector('.app-tab-slider').getBoundingClientRect();
    const open = document.querySelector('.app-tab[aria-current=page]').getBoundingClientRect();
    const band = document.querySelector('.app-band').getBoundingClientRect();
    return { same: shape(a) === shape(b), under: Math.abs(slider.x - open.x) < 1 && Math.abs(slider.width - open.width) < 1,
      joined: Math.abs(band.y - open.bottom) < 1 && band.width === innerWidth && band.height > 6,
      gap: b.getBoundingClientRect().x - a.getBoundingClientRect().right };
  })()`);
  await clickText("header button", "People");
  await pause(500);
  const onPeople = await tabs();
  check("both tabs have the same shape, with only a sliver between them", onPeople.same && onPeople.gap > 2 && onPeople.gap < 7);
  check("the open tab runs into a full-width band", onPeople.under && onPeople.joined);
  await shot("47-tab-people");
  await clickText("header button", "Manage");
  await pause(500);
  const onManage = await tabs();
  check("the white tab slides to the one you open", onManage.under && onManage.joined);
  check("and only that page is left after the switch", await js("document.querySelectorAll('#app-main > *').length === 1 && !!document.querySelector('#app-main aside')"));
  await shot("48-tab-manage");
  await clickText("header button", "People");
  await pause(500);
  check("nothing is said while all is well", (await js("document.querySelector('header [role=status]').textContent.trim()")) === "");
  await js(`document.querySelector('[title="Account menu"]').click()`); await pause(300);
  await shot("19-menu");
  check("the menu shows the version", (await js("document.querySelector('[role=menu]').textContent")).includes(`v${VERSION}`));
  await clickText("[role=menuitem]", "What's new");
  check("What's new opens from the menu", await js("!!document.querySelector('[role=dialog]')"));
  await key("Escape");
  check("and focus returns to the account button", (await js("document.activeElement.title")) === "Account menu");
  await open({ role: "sender", header: "Fire drill at 3 PM" }, 900, 639);
  check("the header message is shown in the bar", (await js("document.querySelector('header').textContent")).includes("Fire drill at 3 PM"));
  const long = "Fire drill at 3 PM today. Leave your things, use the north stairs and meet at the parking lot until your name is called.";
  await open({ role: "sender", header: long }, 900, 639);
  await shot("53-header");
  const full = () => js("document.querySelector('header .notice-full')?.textContent ?? ''");
  await js("document.querySelector('header .notice-pill').click()"); await pause(300);
  check("a long message opens in full when clicked", (await full()) === long && await js("document.querySelector('header .notice-pill').getAttribute('aria-expanded') === 'true'"));
  await shot("54-header-open");
  await key("Escape"); await sleep(200);
  check("and Escape closes it", (await full()) === "");
  await js(`document.querySelector('header [aria-label="Refresh"]').click()`); await pause(700);
  check("a refresh that was asked for ends with a tick", await js("!!document.querySelector('header [data-done]')"));
  await sleep(2000);
  check("and the button goes back to normal", !(await js("!!document.querySelector('header [data-done]')")));

  // groups and people are listed apart
  await open({}, 900, 639);
  const sections = () => js("[...document.querySelectorAll('[data-chats] section')].map((s) => s.getAttribute('aria-label') + ':' + s.querySelectorAll('[data-chat]').length).join(' ')");
  const shownSections = await sections();
  check(`groups come first, then people, each with its own chats (${shownSections})`, /^Groups:1 People:\d$/.test(shownSections));
  await shot("57-list-sections");
  await js("document.querySelector('[data-chat]').focus()"); await key("ArrowDown");
  check("the arrow keys carry on into the next section", await js("document.activeElement.hasAttribute('data-chat') && document.activeElement.closest('section').getAttribute('aria-label') === 'People'"));
  await js("document.querySelector('[data-chats] button[aria-expanded]').click()"); await sleep(80);
  check("folding a section slides rather than jumps", await js("document.getAnimations().some((a) => a.transitionProperty === 'grid-template-rows')"));
  await pause(500);
  check("a section folds away", (await sections()).startsWith("Groups:0") && !(await text()).includes("Front Desk"));
  await type('input[placeholder="Search chats"]', "front"); await sleep(200);
  check("a search still finds what is folded", (await sections()).startsWith("Groups:1"));
  await type('input[placeholder="Search chats"]', "");
  await restart();
  check("and it stays folded next time", (await sections()).startsWith("Groups:0"));
  await clickText("[data-chats] button[aria-expanded]", "Groups");
  await open({ role: "sender" }, 900, 639);
  check("without groups it is one plain list", await js("!document.querySelector('[data-chats] button[aria-expanded]') && !!document.querySelector('[data-chat]')"));

  // one size for each job
  await open({}, 900, 639);
  const fontOf = (find) => js(`(() => { const el = ${find}; return el ? getComputedStyle(el).fontSize : "missing"; })()`);
  const leaf = (text) => `[...document.querySelectorAll('#app-main *')].find((e) => !e.children.length && e.textContent.trim() === ${JSON.stringify(text)})`;
  const rows = [await fontOf(leaf("Ana Cruz")), await fontOf(leaf("Message number 44")), await fontOf(`document.querySelector('input[placeholder^="Search"]')`), await fontOf("document.querySelector('.app-tab')")];
  check(`names, inputs and tabs are 14px, previews 13px (${rows.join(", ")})`, rows.join() === "14px,13px,14px,14px");
  await clickText("button", "Ana Cruz");
  await pause(500);
  const head = [await fontOf("document.querySelector('#app-main h2')"), await fontOf("document.querySelector('html')"), await fontOf("document.body")];
  check(`the chat header name is a 16px title; the rest scales from 18px (${head.join(", ")})`, head.join() === "16px,18px,14px");
  await shot("49-chat-sizes");
  check("the top bar is a quiet gray", await js("getComputedStyle(document.querySelector('header')).backgroundColor === 'rgb(194, 203, 214)'"));
  check("the buttons and profile share the closed tab's fill", await js("(() => { const bg = (s) => getComputedStyle(document.querySelector(s)).backgroundColor; const tab = getComputedStyle(document.querySelectorAll('.app-tab')[1]).backgroundColor; return tab === 'rgb(233, 237, 242)' && bg('header .refresh-btn') === tab && bg('header .hdr-fg') === tab; })()"));
  check("and the open tab has the plain ink label and no line", await js(`getComputedStyle(document.querySelector('.app-tab[aria-current=page]')).color === (() => { const p = document.createElement('i'); p.style.color = 'var(--color-ink)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; })() && getComputedStyle(document.querySelector('.app-tab-slider')).boxShadow === 'none'`));
  check("the info button sits level with the middle of its bubble", await js("(() => { const all = [...document.querySelectorAll('[data-thread] [aria-label=\"Message info\"]')].filter((e) => e.offsetParent); return all.length > 0 && all.every((i) => { const a = i.getBoundingClientRect(), b = i.parentElement.getBoundingClientRect(); return Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) <= 1; }); })()"));
  const pattern = (selector) => js(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.offsetParent); return el ? getComputedStyle(el).backgroundImage : ""; })()`);
  check("the chat has a pattern behind it", (await pattern("[data-thread]")).includes("doodles-ink.svg"));
  check("and the tile loads", await js("new Promise((done) => { const i = new Image(); i.onload = () => done(i.width === 190); i.onerror = () => done(false); i.src = '/doodles-ink.svg'; })"));
  check("bubbles keep their distance from both sides", await js("(() => { const t = [...document.querySelectorAll('[data-thread]')].find((e) => e.offsetParent).getBoundingClientRect(); const all = [...document.querySelectorAll('[data-thread] .rounded-2xl')].filter((e) => e.offsetParent).map((e) => e.getBoundingClientRect()); return all.length > 3 && all.every((r) => r.left - t.left >= 28 && t.right - r.right >= 28); })()"));
},
"window-and-panels": async () => {
  // window size, against the stand-in desktop shell (the real window still needs trying by hand)
  const win = (expr) => js(`(() => { const w = window.__win; return ${expr}; })()`);
  const sized = (width, height) => win(`w.width === ${width} && w.height === ${height}`);
  const resize = async (width, height, maximized = false) => {
    await js(`(() => { const w = window.__win; w.maximized = ${maximized}; if (!${maximized}) { w.width = ${width}; w.height = ${height}; }
      w.callbacks[w.listeners["tauri://resize"]]({ event: "tauri://resize", id: 1, payload: { width: ${width}, height: ${height} } }); })()`);
    await sleep(900); // the size is saved on a timer
  };
  const called = (cmd) => js(`window.__tauriCalls.filter((c) => c === "${cmd}").length`);
  const inOrder = (first, then) => js(`(() => { const c = window.__tauriCalls; return c.indexOf("${first}") >= 0 && c.indexOf("${first}") < c.indexOf("${then}"); })()`);
  const relaunch = async () => {
    await js("window.__old = 1");
    await cdp("Page.reload");
    for (let i = 0; i < 100 && !(await js("!window.__old && !!window.__atReady").catch(() => false)); i++) await sleep(100);
    await sleep(900);
  };
  await open({ signedOut: true, desktop: true, staleProfile: true }, 1040, 640);
  check("the window is sized before it is shown", await inOrder("plugin:window|set_size", "app_ready"));
  check("signed out, it first shows the sign-in page at the full size", (await sized(1040, 640)) && await js("window.__atReady.form && !window.__atReady.header && !window.__atReady.boot"));
  check("a profile left behind is dropped", await js("JSON.parse(localStorage.getItem('oas-cache:v3:profile') || 'null') === null"));
  await type('input[autocomplete="username"]', "riza@example.test");
  await type('[aria-label="Password"]', "secret");
  await js("document.querySelector('form').requestSubmit()"); await sleep(1800);
  check("signing in leaves the window as it is", await js("!!document.querySelector('header')") && (await called("plugin:window|set_size")) === 1 && await sized(1040, 640));
  await js(`document.querySelector('[title="Account menu"]').click()`); await pause(300);
  await clickText("[role=menuitem]", "Sign out");
  await sleep(1200);
  check("and so does signing out", (await called("plugin:window|set_size")) === 1 && (await called("plugin:window|set_min_size")) === 1 && await sized(1040, 640));
  await open({ desktop: true }, 1040, 640);
  check("it never goes below its normal size", await win("w.min.width === 1040 && w.min.height === 640"));
  await relaunch();
  check("with saved data the app is what first appears", await js("window.__atReady.header && !window.__atReady.boot && !window.__atReady.form"));
  await resize(1200, 800);
  check("a new size is remembered", (await js("JSON.parse(localStorage.getItem('oas-window')).width")) === 1200);
  await resize(1920, 1040, true);
  check("maximizing keeps the size to restore to", await js("(() => { const s = JSON.parse(localStorage.getItem('oas-window')); return s.maximized && s.width === 1200; })()"));
  await js("localStorage.setItem('oas-window:admin', '{}')");
  await relaunch();
  check("the size comes back on the next start, maximized once shown", (await sized(1200, 800)) && await win("w.maximized") && await inOrder("app_ready", "plugin:window|maximize"));
  check("and the sizes older versions kept per screen are dropped", await js("localStorage.getItem('oas-window:admin') === null"));
  await js("localStorage.removeItem('oas-window'); localStorage.setItem('test-area', JSON.stringify({ width: 1280, height: 640 }))");
  await relaunch();
  check("on a small screen the window never asks for more than fits", await win("w.min.height === 600 && w.height <= 640 && w.width <= 1280"));
  await open({ desktop: true, role: "receiver" }, 1040, 640);
  check("a receiver gets the same window", await sized(1040, 640));

  // how the screens stretch when the window is made bigger
  await open({}, 1280, 800);
  await clickText("button", "Ana Cruz");
  await shot("20-chat-large");
  await clickText("header button", "Manage");
  await shot("21-manage-large");
  await open({ role: "receiver" }, 1040, 640);
  check("with the history in a centred column", await js("(() => { const c = document.querySelector('[data-column]'), r = c.getBoundingClientRect(), t = c.parentElement.getBoundingClientRect(); return r.width === 640 && Math.abs((r.left + r.right) / 2 - (t.left + t.right) / 2) < 8; })()"));
  await shot("22-receiver-large");

  // panels, popovers and the profile dialog
  await open({}, 900, 639);
  const has = (s) => js(`!!document.querySelector(${JSON.stringify(s)})`);
  const shown = (label) => js(`[...document.querySelectorAll('h3')].some((h) => h.textContent.includes(${JSON.stringify(label)}))`);
  await clickText("button", "Ana Cruz");
  const chip = 'button[title="Please come to my desk"]';
  check("quick shouts are on screen without opening anything", await js(`!!document.querySelector('${chip}').offsetParent`));
  check("the counter stays away while the box is empty", !(await text()).includes("/250"));
  await type(composer, "x".repeat(210));
  check("and appears near the limit", (await text()).includes("210/250"));
  await type(composer, "y".repeat(400));
  check("a message stops at 250 characters", (await js(`document.querySelector('${composer}').value.length`)) === 250);
  await type(composer, "");
  const posts = () => calls.filter((c) => c.method === "POST" && c.path === "/rest/v1/notifications").length;
  await clickText("button", "Please come to my desk");
  check("one tap sends a quick shout", posts() === 1);
  check("the chips rest during the cooldown", await js(`document.querySelector('${chip}').disabled`));
  await shot("14-quick");
  await js(`document.querySelector('[aria-label="Edit quick shouts"]').click()`); await pause(500);
  await shot("23-quick-edit");
  check("the pencil opens editing", await js(`!!document.querySelector('[aria-label="New quick shout"]')`));
  await key("Escape");
  await pause(300);
  check("Escape closes the quick shout editor", !(await js(`!!document.querySelector('[aria-label="New quick shout"]')`)));
  check("runs from one person share a tail", await js(`(() => { const all = [...document.querySelectorAll('[data-thread] .group > div')]; const tails = all.filter((b) => /rounded-t[lr]-none/.test(b.className)); return tails.length > 0 && tails.length < all.length; })()`));
  // reading further up when something arrives
  await js(`(() => { const el = document.querySelector('[data-thread]'); el.scrollTop = 0; el.dispatchEvent(new Event("scroll")); })()`);
  const late = { id: "n-late", sender_id: ANA, recipient_id: ME, message: "Arrived while reading up", status: "sent", batch_id: "b-late", group_id: null, created_at: new Date().toISOString(), delivered_at: null, acknowledged_at: null };
  world.notes.push(late);
  await push("INSERT", late);
  await pause(500);
  check("a new shout offers a way down instead of jumping", !(await atBottom()) && (await text()).includes("New messages"));
  await shot("24-new-messages");
  await clickText("button", "New messages");
  check("which goes to the newest", await atBottom() && !(await text()).includes("New messages"));
  await clickText("button", "Cara Lim");
  await shot("25-offline-chat");
  check("an empty chat has its message in the middle", await js(`(() => { const t = [...document.querySelectorAll('[data-thread]')].find((e) => e.offsetParent); const m = t.querySelector('[data-empty]'); if (!m) return false; const a = t.getBoundingClientRect(), b = m.getBoundingClientRect(); return Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) < 16 && Math.abs((a.left + a.right) / 2 - (b.left + b.right) / 2) < 16; })()`));
  check("an offline chat keeps the box, disabled, with the reason", await js(`(() => { const i = document.querySelector('${composer}'); return !!i && i.disabled && i.placeholder.includes("Offline") && document.querySelector('${chip}').disabled; })()`));
  await clickText("button", "Ana Cruz");
  await js(`document.querySelector('[aria-label="Emoji and GIFs"]').click()`); await pause(400);
  await shot("15-emoji");
  await key("Escape");
  await js(`[...document.querySelectorAll('[aria-label="Message info"]')].at(-1).click()`); await pause(500);
  await shot("16-info");
  check("message info opens", await shown("Info"));
  await key("Escape");
  check("Escape closes message info", !(await shown("Info")));
  await clickText("button", "Front Desk");
  await js(`document.querySelector('[title="Group info"]').click()`); await pause(500);
  await shot("17-group");
  check("group panel opens", await has("aside h3"));
  await key("Escape");
  await pause(300);
  check("Escape closes the group panel", !(await js(`[...document.querySelectorAll('h4')].some((h) => h.textContent.includes('Online ·'))`)));
  await clickText("button", "Ana Cruz");
  await js(`document.querySelector('[title="Contact info"]').click()`); await pause(500);
  await shot("56-person");
  check("a person's name in the chat header opens their profile", await js(`(() => { const p = document.querySelector('aside[aria-label="Contact info"]'); return !!p && p.textContent.includes("Ana Cruz") && p.textContent.includes("Department") && p.textContent.includes("@"); })()`));
  const linedUp = (panel) => js(`Math.abs(document.querySelector('${panel} header').getBoundingClientRect().bottom - document.querySelector('[data-thread]').previousElementSibling.getBoundingClientRect().bottom) < 0.6`);
  check("its header line meets the chat header's", await linedUp('aside[aria-label="Contact info"]'));
  await key("Escape"); await pause(300);
  check("and Escape closes it", !(await has('aside[aria-label="Contact info"]')));
  await js(`document.querySelector('[title="Account menu"]').click()`); await pause(300);
  await key("Escape");
  check("Escape closes the account menu", !(await has('[role=menu]')));
  await js(`document.querySelector('[title="Account menu"]').click()`); await pause(300);
  await clickText("[role=menuitem]", "Edit profile");
  await shot("18-profile");
  check("profile dialog takes focus", await js(`!!document.activeElement.closest('[role=dialog]')`));
  await key("Escape");
  check("Escape closes the profile dialog", !(await has('[role=dialog]')));

  // several quick shouts, and a group conversation
  await open({ manyQuick: true }, 900, 639);
  await clickText("button", "Front Desk");
  await pause(400);
  await shot("26-group-chat");
  check("a group message names its sender", await js(`[...document.querySelectorAll('[data-thread] p')].some((p) => p.textContent === "Ana Cruz")`));
  const strip = (expr) => js(`(() => { const el = document.querySelector('[aria-label="Quick shouts"]'); return ${expr}; })()`);
  check("extra quick shouts stay on one line, to be scrolled", await strip("el.scrollWidth > el.clientWidth && el.offsetHeight < 52"));
  await strip(`el.dispatchEvent(new WheelEvent("wheel", { deltaY: 200, bubbles: true, cancelable: true }))`);
  await sleep(200);
  check("and the mouse wheel moves them", await strip("el.scrollLeft > 0"));

  // a plain sender has no group list but must see group shouts sent to them
  await open({ role: "sender" }, 900, 639);
  await clickText("button", "Ana Cruz");
  check("sender sees a group shout under the person who sent it", (await text()).includes("Group notice for everyone"));

  // receiver
  await open({ role: "receiver", header: "Fire drill at 3 PM", unanswered: true }, 450, 679);
  await shot("08-receiver");
  const names = await js(`[...document.querySelectorAll('main p')].filter((p) => p.textContent === 'Ana Cruz').length`);
  const fromAna = await js(`[...document.querySelectorAll('main p')].filter((p) => /^(Message number|Group notice)/.test(p.textContent)).length`);
  check("shouts in a row from one person share one name", names >= 1 && names <= 2 && fromAna > 10);
  check("only the unanswered shout is marked as waiting", (await text()).split("Waiting for you").length === 2
    && (await js(`document.querySelectorAll('[aria-label="Acknowledged"]').length`)) === fromAna);
  check("receiver history opens at the newest shout", await atBottom());
  check("with the pattern behind it", await js("getComputedStyle(document.querySelector('[data-thread]')).backgroundImage.includes('doodles-ink.svg')"));
  check("receiver sees the header message", (await text()).includes("Fire drill at 3 PM"));
  check("in the bar, like everyone else", await js("!!document.querySelector('header .notice-pill')"));
},
"updates-and-popup": async () => {
  // What's new, after sign-in only
  await open({ role: "receiver", whatsNew: true }, 450, 679);
  await shot("09-whatsnew");
  check("What's new opens after sign-in", await js("!!document.querySelector('[role=dialog]')"));
  check("focus lands on Got it", (await js("document.activeElement.textContent.trim()")) === "Got it");
  await key("Escape");
  check("Escape closes it", !(await js("!!document.querySelector('[role=dialog]')")));

  // the card: a band, four cards and short lists; older versions folded away
  const card = () => js("document.querySelector('[role=dialog]')?.innerText ?? ''");
  const fits = () => js("(() => { const d = document.querySelector('[role=dialog]').getBoundingClientRect(), b = [...document.querySelectorAll('[role=dialog] button')].find((x) => x.textContent.trim() === 'Got it').getBoundingClientRect(); return d.top >= 0 && d.bottom <= innerHeight && d.left >= 0 && d.right <= innerWidth && b.bottom <= innerHeight && b.width > 0; })()");
  const fold = (name) => js(`[...document.querySelectorAll('[role=dialog] button[aria-expanded]')].find((b) => b.textContent.includes(${JSON.stringify(name)}))`);
  for (const [who, width, height] of [["receiver", 450, 679], ["sender", 1040, 640]]) {
    for (const appearance of ["light", "dark"]) {
      await open({ role: who, whatsNew: true, appearance }, width, height);
      check(`the card has the megaphone band and the version (${who}, ${appearance})`, await js(`!!document.querySelector('[data-whats-new-band] img[data-mark]') && document.querySelector('[data-whats-new-band]').innerText.includes('v${VERSION}')`));
      check(`with four highlight cards and its short lists (${who}, ${appearance})`, await js("document.querySelectorAll('[role=dialog] [data-highlight]').length === 4 && ['added', 'changed', 'fixed'].every((k) => !!document.querySelector(`[role=dialog] [data-group=${k}]`))"));
      check(`it fits the window, with Got it in view (${who}, ${appearance})`, await fits());
      check(`and is readable (${who}, ${appearance})`, !(await faint()).length && !(await barriers()).length);
      check(`older versions are folded away (${who}, ${appearance})`, !(await card()).includes("v0.1.20") && !(await card()).includes("Paste a screenshot"));
      await shot(`09-whatsnew-${who}-${appearance}`);
    }
  }
  await open({ role: "sender", whatsNew: true }, 1040, 640);
  await clickText("[role=dialog] button", "Earlier versions");
  check("Earlier versions lists the older releases", (await card()).includes("v0.1.20") && !(await card()).includes("Paste a screenshot") && await js("[...document.querySelectorAll('[role=dialog] button[aria-expanded]')].find((b) => b.textContent.includes('Earlier')).getAttribute('aria-expanded') === 'true'"));
  await clickText("[role=dialog] button", "v0.1.20");
  check("and one opens to its notes", (await card()).includes("Paste a screenshot"));
  await shot("09-whatsnew-earlier");
  check("still fits the window", await fits());
  await key("Escape");
  check("Escape closes it", !(await js("!!document.querySelector('[role=dialog]')")));
  await open({ role: "sender", whatsNew: true }, 1040, 640);
  await js("document.querySelector('[role=dialog] [aria-label=Close]').click()"); await pause(300);
  check("the x closes it, and it is not shown again until the next update", !(await js("!!document.querySelector('[role=dialog]')")) && (await js("localStorage.getItem('oas-changelog-seen')")) === VERSION);

  // updates
  const ran = (cmd) => js(`window.__tauriCalls.filter((c) => c === ${JSON.stringify(cmd)}).length`);
  const header = () => js("document.querySelector('header [role=status]').textContent.trim()");
  await open({ desktop: true, update: true }, 900, 639); await pause(800);
  check("a setup install updates by itself", (await ran("plugin:updater|install")) === 1);
  await open({ desktop: true, update: true, bundle: "msi" }, 900, 639); await pause(800);
  check(`an MSI install downloads, then waits to be asked (${await header()})`, (await ran("plugin:updater|install")) === 0 && (await ran("plugin:updater|download")) === 1 && (await header()).includes("Click to install"));
  await shot("58-update-ready");
  await js("document.querySelector('header .notice-pill').click()"); await pause(500);
  check("and installs when clicked", (await ran("plugin:updater|install")) === 1);
  await open({ desktop: true, update: true, shoutOpen: true }, 900, 639); await pause(800);
  check("an unanswered shout holds the update back", (await ran("plugin:updater|install")) === 0 && (await header()).includes("installs when you're done"));
  await js("localStorage.setItem('oas-shout-open', '0')"); await sleep(5600);
  check("and it goes in once the shout is answered", (await ran("plugin:updater|install")) === 1);
  await open({ desktop: true }, 900, 639); await pause(800);
  const looked = await ran("plugin:updater|check");
  await js(`(() => { for (const s of window.__subs || []) { const i = s.changes.findIndex((c) => c.table === "app_update"); if (i >= 0) s.send([null, null, s.topic, "postgres_changes", { ids: [i + 1], data: { type: "UPDATE", schema: "public", table: "app_update", record: { id: 1 }, old_record: {}, columns: [], commit_timestamp: new Date().toISOString() } }]); } })()`);
  await pause(600);
  check(`Push update makes an open app look at once (${looked} to ${await ran("plugin:updater|check")})`, (await ran("plugin:updater|check")) === looked + 1);

  // incoming shout popup
  await open({ pending: true, alert: true }, 520, 400);
  await pause(800);
  // the real window is resized to the popup's height; do the same before the picture
  const fitShot = async (name) => {
    const height = await js(`Math.ceil(document.querySelector('header').parentElement.getBoundingClientRect().height)`);
    await cdp("Emulation.setDeviceMetricsOverride", { width: 520, height, deviceScaleFactor: 1, mobile: false });
    await sleep(200);
    await shot(name);
    return height;
  };
  await fitShot("10-popup");
  // the corner, enlarged over a colored backdrop
  await js("document.documentElement.style.background = '#2563eb'");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 60, height: 60, deviceScaleFactor: 8, mobile: false });
  await sleep(200);
  await shot("10b-popup-corner");
  await js("document.documentElement.style.background = ''");
  const popupHeight = () => js("Math.round(document.querySelector('header').parentElement.getBoundingClientRect().height)");
  check("the popup has a thin outline, with no color of its own behind it", await js("(() => { const box = document.querySelector('header').parentElement; const line = getComputedStyle(box, '::after'); return line.borderTopWidth === '1px' && line.borderTopStyle === 'solid' && getComputedStyle(box).backgroundColor === 'rgba(0, 0, 0, 0)'; })()"));
  const size = (selector) => js(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).fontSize`);
  check("the shout is 20px and the sender 16px in the popup", (await size("h2")) === "16px"
    && (await js(`getComputedStyle([...document.querySelectorAll('p')].find((p) => p.textContent.startsWith('First:'))).fontSize`)) === "20px");
  check("and says how many more are waiting", (await text()).includes("1 more shout waiting"));
  check("popup shows the first shout and the count", (await text()).includes("First:") && (await text()).includes("1 of 2"));
  await js(`(() => { const b = [...document.querySelectorAll('button')].find((e) => e.textContent.trim() === 'Acknowledged'); b.click(); b.click(); })()`);
  await pause(700);
  const acks = calls.filter((c) => c.method === "PATCH" && c.body.status === "acknowledged");
  check("a double click acknowledges one shout only", acks.length === 1 && (await text()).includes("Second:"));
  check("the window was shown", (await js("window.__tauriCalls.some((c) => c.includes('show'))")));
  check("the chime plays once the window is up", await js("(() => { const calls = window.__tauriCalls; const sound = calls.indexOf('sound chime.mp3'); return sound > calls.indexOf('plugin:window|show') && calls.includes('plugin:window|show'); })()"));
  const second = world.notes.find((n) => n.id === "n2");
  second.status = "acknowledged"; // as if pressed on another computer
  await push("UPDATE", second);
  await pause(500);
  check("acknowledged elsewhere: the popup clears and hides", !(await text()).includes("Second:") && (await js("window.__tauriCalls.some((c) => c.includes('hide'))")));
  const third = { id: "n3", sender_id: ANA, recipient_id: ME, message: "Third: live shout", status: "sent", batch_id: "b3", group_id: null, created_at: new Date().toISOString(), delivered_at: null, acknowledged_at: null };
  world.notes.push(third);
  await push("INSERT", third);
  await sleep(250);
  check("a pushed shout is on screen within a quarter second", (await text()).includes("Third:"));
  await pause(300);
  check("and is marked delivered", third.status === "delivered");
  world.notes.find((n) => n.id === "n3").status = "acknowledged"; // missed event: the catch-up must notice
  await js(`window.dispatchEvent(new Event("focus"))`);
  await pause(700);
  check("a missed acknowledgement is picked up on focus", !(await text()).includes("Third:"));
  const fourth = { ...third, id: "n4", message: "Fourth: reply to me", status: "sent" };
  world.notes.push(fourth);
  await push("INSERT", fourth);
  await pause(500);
  const closed = await popupHeight();
  await clickText("button", "Reply");
  check("reply box takes focus", (await js("document.activeElement.getAttribute('aria-label')")) === "Reply");
  const open_ = await popupHeight();
  await clickText("button", "Cancel");
  check(`the popup keeps its height through Reply and Cancel (${closed}, ${open_}, ${await popupHeight()})`, open_ === closed && (await popupHeight()) === closed);
  await clickText("button", "Reply");
  await fitShot("11-popup-reply");
},
"audit-and-colors": async () => {
  // the audit log as conversations
  await open({ manyNotes: true }, 1040, 639);
  await clickText("header button", "Manage");
  await clickText("aside button", "Audit log");
  await pause(900);
  const reads = () => calls.filter((c) => c.method === "GET" && c.path === "/rest/v1/notifications").length;
  const list = () => js("[...document.querySelectorAll('[data-conversations] button')].map((b) => b.title.replace(/\\s+/g, ' '))");
  const bubbles = () => js("document.querySelectorAll('[data-audit-thread] .group').length");
  const thread = () => js("document.querySelector('[data-audit-thread]').innerText");
  const titles = await list();
  check(`chats is the default view, one row per conversation (${titles.join(" | ")})`,
    titles.length === 3 && ["Ana Cruz ↔ Riza Santos", "Ben Reyes ↔ Riza Santos", "Front Desk"].every((want) => titles.some((t) => t.split(" ↔ ").sort().join(" ↔ ") === want)));
  await shot("44-audit-chats-group");
  const readsAtOpen = reads();
  await clickText("[data-conversations] button", "Ana Cruz");
  check("a pair shows one person on each side", await js(`(() => { const all = [...document.querySelectorAll('[data-audit-thread] .group')]; return all.some((b) => b.className.includes("items-end")) && all.some((b) => b.className.includes("items-start")); })()`));
  const latest = world.notes.filter((n) => !n.group_id && [n.sender_id, n.recipient_id].sort().join() === [ANA, ME].sort().join())
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)).at(-1);
  const sentBy = latest.sender_id === ANA ? "Ana Cruz" : "Riza Santos";
  check(`whoever sent the latest message is named first (${sentBy})`, (await list()).some((t) => t.startsWith(sentBy + " ↔") && t.includes("Ana Cruz"))
    && (await js("document.querySelector('[data-audit-thread]').previousElementSibling.textContent.trim()")).startsWith(sentBy));
  check("and that message sits on their side, the left", await js("[...document.querySelectorAll('[data-audit-thread] .group')].at(-1).className.includes('items-start')"));
  check("with how long until seen", (await thread()).includes("seen in 1.0m"));
  check("opening and switching conversations asks the server for nothing", reads() === readsAtOpen);
  await shot("45-audit-chats-pair");
  const before2 = await bubbles();
  await clickText("[data-audit-thread] button", "Load older for this conversation");
  await pause(500);
  check(`Load older costs one request and adds that conversation's messages (${before2} to ${await bubbles()})`, reads() === readsAtOpen + 1 && (await bubbles()) > before2 && !(await thread()).includes("The form is ready"));
  await clickText("[data-conversations] button", "Front Desk");
  await clickText("[data-audit-thread] button", "seen 1 of 1");
  check("a group shout says who has seen it", await js(`[...document.querySelectorAll('h3')].some((h) => h.textContent.includes("acknowledged"))`));
  await key("Escape");
  await type('input[placeholder^="Search messages"]', "form is ready");
  await clickText('button[type="submit"]', "Search");
  await pause(700);
  check("search keeps only matching conversations and marks the message", (await list()).length === 1 && await js("!!document.querySelector('[data-audit-thread] .ring-emerald-500')"));
  await shot("46-audit-chats-search");
  await clickText('[aria-label="View"] button', "table");
  check("the table is still there", await js("!!document.querySelector('table') && !document.querySelector('[data-conversations]')"));
  await restart();
  await clickText("header button", "Manage");
  await clickText("aside button", "Audit log");
  await pause(600);
  check("and the chosen view is remembered", await js("!!document.querySelector('table')"));

  // light and dark
  await windowsMode("dark");
  await open({}, 900, 639);
  check("the app follows Windows into dark", await isDarkNow());
  await windowsMode("light");
  await sleep(300);
  check("and back to light, without a restart", !(await isDarkNow()));
  const toggle = async () => { await js(`document.querySelector('header [aria-label="Dark mode"]').click()`); await sleep(400); };
  check("the mode button sits just left of refresh", await js(`document.querySelector('header [aria-label="Dark mode"]').nextElementSibling.getAttribute('aria-label') === 'Refresh'`));
  await js(`document.querySelector('header [aria-label="Dark mode"]').click()`); await sleep(200);
  check("the new colors sweep in from the button", await js("document.getAnimations().some((a) => a.effect.pseudoElement === '::view-transition-new(root)')"));
  await shot("55-mode-switching");
  await pause(600);
  check("and the sweep is over in under a second", await js("!document.documentElement.classList.contains('mode-switching')"));
  check("the mode button overrides Windows", await isDarkNow());
  await restart();
  check("and is remembered", await isDarkNow());
  await toggle();
  check("pressing it again goes back to light", !(await isDarkNow()) && await js(`document.querySelector('header [aria-label="Dark mode"]').getAttribute('aria-pressed') === 'false'`));
  await open({ pending: true, alert: true, appearance: "dark" }, 520, 400);
  await pause(800);
  check("the popup follows the chosen mode", await isDarkNow());

  // one accent per mode: green in light, yellow in dark. Anything colored the other way is listed.
  const stray = (mode) => js(`(() => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const other = (c) => {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
      if (a < 40 || d < 30 || d / max < 0.3) return false; // see-through or grayish
      const hue = (60 * (max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d) + 360) % 360;
      return ${mode === "dark" ? "hue > 90 && hue < 180" : "hue > 40 && hue < 65"};
    };
    const found = [];
    for (const el of document.querySelectorAll("body *")) {
      // drawings (initials, the logo) and the previews of holiday themes carry their own colors
      if (el.closest("svg, [data-swatch]") || !el.getClientRects().length) continue;
      const s = getComputedStyle(el);
      if (s.visibility === "hidden") continue;
      const hit = [];
      if (other(s.backgroundColor)) hit.push("fill " + s.backgroundColor);
      if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && other(s.color)) hit.push("text " + s.color);
      if (parseFloat(s.borderTopWidth) && other(s.borderTopColor)) hit.push("border " + s.borderTopColor);
      if (parseFloat(s.borderBottomWidth) && other(s.borderBottomColor)) hit.push("line " + s.borderBottomColor);
      if (hit.length) found.push(hit.join(", ") + " on " + el.tagName + " " + (el.getAttribute("class") ?? "").slice(0, 90));
    }
    return found;
  })()`);

  // every screen, in both modes, must stay readable
  for (const mode of ["light", "dark"]) {
    const poor = [], stuck = [], mixed = [];
    const look = async (name) => {
      for (const f of await faint()) poor.push(name + ": " + f);
      for (const b of await barriers()) stuck.push(name + ": " + b);
      for (const m of await stray(mode)) mixed.push(name + ": " + m);
      if (mode === "dark") await shot("dark-" + name);
    };
    const menu = async (label) => {
      await js(`document.querySelector('[title="Account menu"]').click()`); await pause(300);
      if (label) await clickText("[role=menuitem]", label);
    };
    const a = { appearance: mode };
    await open({ ...a, signedOut: true }, 1040, 640); await look("signin");
    check(`the sign-in panel has the pattern, ${mode} mode`, await js("getComputedStyle(document.querySelector('.login-brand')).backgroundImage.includes('doodles-light.svg')"));
    await open({ ...a, manyQuick: true }, 900, 639);
    await clickText("button", "Ana Cruz"); await look("chat");
    check(`the open tab stands apart from the closed one, ${mode} mode`, await js(`getComputedStyle(document.querySelector('.app-tab-slider')).backgroundColor === "${mode === "dark" ? "rgb(43, 58, 66)" : "rgb(255, 255, 255)"}" && /233, 237, 242|0\\.06\\)/.test(getComputedStyle(document.querySelectorAll('.app-tab')[1]).backgroundColor)`));
    check(`the open tab's label is plain, not accent coloured, ${mode} mode`, await js(`getComputedStyle(document.querySelector('.app-tab[aria-current=page]')).color === (() => { const p = document.createElement('i'); p.style.color = 'var(--color-ink)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; })()`));
    check(`my bubbles are ${mode === "dark" ? "a muted gold" : "pale green"} in ${mode} mode`, await js(`(() => { const b = [...document.querySelectorAll('[data-thread] .bubble-mine')].find((e) => e.offsetParent); return !!b && ${mode === "dark" ? "getComputedStyle(b).backgroundColor === 'rgb(87, 69, 20)'" : "getComputedStyle(b).backgroundColor === 'rgb(209, 250, 229)'"}; })()`));
    check(`the chat pattern suits ${mode} mode`, await js(`getComputedStyle([...document.querySelectorAll('[data-thread]')].find((e) => e.offsetParent)).backgroundImage.includes("doodles-${mode === "dark" ? "light" : "ink"}.svg")`));
    await js(`document.querySelector('[aria-label="Emoji and GIFs"]').click()`); await pause(500); await look("emoji"); await key("Escape");
    await js(`document.querySelector('[aria-label="Edit quick shouts"]').click()`); await pause(500); await look("quick-edit"); await key("Escape");
    await js(`[...document.querySelectorAll('[aria-label="Message info"]')].at(-1).click()`); await pause(500); await look("info"); await key("Escape");
    await clickText("button", "Front Desk");
    await js(`document.querySelector('[title="Group info"]').click()`); await pause(500); await look("group"); await key("Escape");
    await clickText("button", "Ana Cruz");
    await js(`document.querySelector('[title="Contact info"]').click()`); await pause(500); await look("person"); await key("Escape");
    await menu(); await look("menu"); await key("Escape");
    await menu("Edit profile"); await look("profile"); await key("Escape");
    await menu("What's new"); await look("whatsnew"); await key("Escape");
    await cdp("Emulation.setDeviceMetricsOverride", { width: 1040, height: 639, deviceScaleFactor: 1, mobile: false });
    await clickText("header button", "Manage"); await look("users");
    await clickText("aside button", "Groups"); await look("groups");
    await clickText("aside button", "Audit log"); await pause(600); await look("audit");
    check(`and the audit log's, ${mode} mode`, await js("getComputedStyle(document.querySelector('[data-audit-thread]')).backgroundImage.includes('doodles-')"));
    await clickText('[aria-label="View"] button', "table"); await look("audit-table");
    await clickText("aside button", "Dev");
    for (const tool of ["Releases", "Broadcast", "Test", "Connection", "Device"]) {
      await clickText("[role=tab]", tool); await look("dev-" + tool.toLowerCase());
    }
    await open({ ...a, role: "receiver", header: "Fire drill at 3 PM", unanswered: true }, 450, 679); await look("receiver");
    await open({ ...a, pending: true, alert: true }, 520, 400); await pause(800); await look("popup");
    check(`the popup's button is ${mode === "dark" ? "yellow" : "green"} in ${mode} mode`, await js(`getComputedStyle([...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Acknowledged')).backgroundColor === "${mode === "dark" ? "rgb(230, 185, 63)" : "rgb(4, 120, 87)"}"`));
    check(`and its message bubble too, ${mode} mode`, await js(`getComputedStyle(document.querySelector('[data-bubble]')).backgroundColor === "${mode === "dark" ? "rgb(87, 69, 20)" : "rgb(209, 250, 229)"}"`));
    check(`the popup's title has our megaphone, ${mode} mode`, await js("!!document.querySelector('header [data-megaphone]')"));
    await clickText("button", "Reply"); await look("popup-reply");
    check(`no ${mode === "dark" ? "green" : "yellow"} on any screen in ${mode} mode (${mixed.length} found)`, !mixed.length);
    for (const m of [...new Set(mixed)].slice(0, 30)) console.log("  ", m.slice(0, 220));
    check(`everything can be used from the keyboard and has a name, ${mode} mode (${stuck.length} not)`, !stuck.length);
    for (const s of [...new Set(stuck)].slice(0, 30)) console.log("  ", s.slice(0, 220));
    check(`text is readable on every screen in ${mode} mode (${poor.length} faint)`, !poor.length);
    for (const p of [...new Set(poor)].slice(0, 30)) console.log("  ", p.slice(0, 220));
  }
  await windowsMode("light");

  // no fixed colors that would stay light in dark mode
  const sources = readdirSync("src", { recursive: true }).filter((f) => /\.vue$/.test(f));
  const fixed = sources.flatMap((f) => readFileSync(join("src", f), "utf8").split("\n")
    .filter((line) => /(?<![\w-])(bg-white(?!\/20)|border-white|bg-slate-(700|800|900)|bg-\[#)/.test(line) && !/translate-x-4|text-neutral-800|border-t-emerald-600 shadow/.test(line))
    .map((line) => f + ": " + line.trim().slice(0, 100)));
  check("no fixed light or dark colors are left in the screens", !fixed.length);
  for (const f of fixed.slice(0, 8)) console.log("  ", f);
},
"offline": async () => {
  // server unreachable with an expired session: not a sign-out
  await open({ offline: true, expired: true, fast: 20 }, 900, 639);
  await sleep(2000); // the auth library retries for about 30 s before giving up: 1.5 s on the fast clock
  await shot("12-offline-no-cache");
  check("offline first start says the server is unreachable", (await text()).includes("Can't reach the server"));
  check("and keeps the session", await js("!!localStorage.getItem('sb-mock-auth-token')"));

  await open({ fast: 20 }, 900, 639);
  scenario.offline = true;
  await js(`(() => { const s = JSON.parse(localStorage.getItem("sb-mock-auth-token")); s.expires_at = Math.floor(Date.now() / 1000) - 600; localStorage.setItem("sb-mock-auth-token", JSON.stringify(s)); })()`);
  await js("window.__old = 1");
  await cdp("Page.reload");
  for (let i = 0; i < 100 && (await js("!!window.__old").catch(() => true)); i++) await sleep(100);
  await sleep(1500);
  await shot("13-offline-cached");
  check("offline start with saved data shows the app at once", (await text()).includes("Ana Cruz"));
  await sleep(2000);
  check("then says it is showing saved data", (await text()).includes("Showing saved data"));
  check("and is still signed in", await js("!!localStorage.getItem('sb-mock-auth-token')"));
},
"sign-up": async () => {
  // signing up a new organization: the form is in the app, only paying happens in the browser
  const fill = async (values) => { for (const [name, value] of Object.entries(values)) await type(`#signup-${name}`, value); };
  const send = async () => { await js("document.querySelector('.signup form').requestSubmit()"); await pause(500); };
  const errorOn = (name) => js(`document.querySelector('[data-error="${name}"]')?.textContent ?? ""`);
  const sent = () => calls.filter((c) => c.path === "/functions/v1/create-checkout");
  const good = { org_name: "Acme Clinic", full_name: "Ana Cruz", username: "Ana", password: "long-enough-1", seats: "8", billing_email: "ana@acme.test" };
  await open({ signedOut: true, desktop: true, unpaid: true, takenName: true, appearance: "light" }, 1040, 640);
  await clickText("button", "Create an organization");
  check("sign-up opens in the app, beside the same panel", await js("document.querySelector('.signup h1').textContent === 'Create your organization' && document.querySelectorAll('.signup input').length === 6 && !!document.querySelector('.login-brand')"));
  check("and fits the window", await js("(() => { const f = document.querySelector('.signup').getBoundingClientRect(); return f.top >= 0 && f.bottom <= innerHeight && f.right <= innerWidth; })()"));
  check("its text is readable", !(await faint()).length);
  await shot("80-signup");
  const onStep = () => js("document.querySelector('.signup [aria-current=step]').textContent.replace(/[0-9]/g, '').trim()");
  const fits = () => js("(() => { const f = document.querySelector('.signup').getBoundingClientRect(); return f.top >= 0 && f.bottom <= innerHeight && f.width === 360; })()");
  const press = async (name) => { await js(`document.querySelector('.signup [aria-label="${name}"]').click()`); await sleep(100); };
  await send();
  check("an empty first step is explained, and only it", !!(await errorOn("org_name")) && !(await errorOn("username")) && (await onStep()) === "Organization" && !sent().length);
  check("with the cursor in the first one", await js("document.activeElement.id === 'signup-org_name'"));
  await fill({ org_name: good.org_name, seats: "4" });
  await send();
  check("fewer than 5 people is refused", (await errorOn("seats")) === "5 to 500 people." && (await onStep()) === "Organization");
  await fill({ seats: "7" });
  await press("More people");
  check("the plus button adds a seat", await js("document.querySelector('#signup-seats').value === '8'"));
  await send();
  check("then comes your own sign-in", (await onStep()) === "Account" && await js("document.activeElement.id === 'signup-full_name'"));
  await shot("80-signup-account");
  await send();
  check("an empty second step is explained field by field", !!(await errorOn("full_name")) && !!(await errorOn("username")) && !!(await errorOn("password")) && !!(await errorOn("billing_email")) && !sent().length);
  check("and still fits the window with everything wrong", await fits());
  await shot("80-signup-errors");
  await fill(good);
  await clickText(".signup button", "Back");
  await send();
  check("back and forth keeps what was typed", await js("document.querySelector('#signup-org_name').value === 'Acme Clinic' && document.querySelector('#signup-password').value === 'long-enough-1'"));
  await fill({ seats: "2" });
  await send();
  check("what is wrong on the first step leads back to it", (await onStep()) === "Organization" && !!(await errorOn("seats")) && !sent().length);
  await fill({ seats: "8" });
  await send();
  await send();
  check("what the server refuses shows on its field", (await errorOn("username")).includes("taken"));
  await fill({ username: "ana.cruz" });
  await send();
  check("a good form is sent, tidied", sent().at(-1)?.body.username === "ana.cruz" && sent().at(-1)?.body.seats === 8);
  check("and opens the payment page in the browser", (await tauri("plugin:opener|open_url")) === 1);
  check("then waits for the payment", await js("document.querySelector('[data-waiting]')?.textContent.includes('ana.cruz')"));
  check("keeping which sign-up is unpaid", await js(`localStorage.getItem('shout.pendingSignup') === '${uid(70)}'`));
  check("and not the password", !(await js("Object.values(localStorage).some((v) => v.includes('long-enough-1'))")));
  await shot("81-signup-waiting");
  await clickText("button", "I've paid");
  check("pressing I've paid too early says so", await js("document.querySelector('[data-waiting] [role=alert]')?.textContent.includes('not confirmed yet')"));
  await clickText("button", "Change details");
  check("going back keeps what was typed", await js("document.querySelector('#signup-org_name').value === 'Acme Clinic' && document.querySelector('#signup-password').value === 'long-enough-1'"));
  await send();
  check("and trying again replaces the unpaid sign-up", sent().at(-1)?.body.previous === uid(70));
  scenario.unpaid = false;
  // It doesn't ask again within 10 s of the last time: move the page's clock on instead of waiting.
  await js("(() => { const now = Date.now.bind(Date); Date.now = () => now() + 11000; window.dispatchEvent(new Event('focus')); })()");
  await sleep(1500);
  check("coming back after paying signs them in", await js("!!document.querySelector('header [title=\\\"Account menu\\\"]') && !document.querySelector('.signup')"));
  check("remembering the username, and nothing unpaid", await js("localStorage.getItem('shout.rememberedEmail') === 'ana.cruz' && !localStorage.getItem('shout.pendingSignup')"));

  await open({ signedOut: true, desktop: true, unpaid: true, appearance: "dark" }, 1040, 640);
  await clickText("button", "Create an organization");
  check("sign-up in dark mode is readable", !(await faint()).length);
  await shot("82-signup-dark");
  await js("const real = window.__TAURI_INTERNALS__.invoke; window.__TAURI_INTERNALS__.invoke = (c, a) => c === 'plugin:opener|open_url' ? Promise.reject(new Error('no browser')) : real(c, a)");
  await fill(good);
  await send();
  await send();
  check("if the browser will not open, the address is there to copy", await js("document.querySelector('[aria-label=\\\"Payment address\\\"]')?.value.startsWith('https://checkout.stripe.com/')"));
  check("and the waiting screen is readable", !(await faint()).length);
  await shot("83-signup-no-browser-dark");
  await clickText("button", "Change details");
  await clickText(".signup button", "Back");
  await clickText(".signup button", "Back");
  check("and back at sign-in", await js("document.querySelector('form h1').textContent.includes('Welcome') && !document.querySelector('.signup')"));

  // the creator's billing page opens in the browser
  await open({ desktop: true, org: true, role: "owner" }, 1040, 640);
  await clickText("button.app-tab", "Manage");
  await pause(600);
  const orgBlock = () => js("(() => { const b = document.querySelector('[data-org]'); return b && { text: b.textContent.replace(/\\s+/g, ' ').trim(), label: b.getAttribute('aria-label') }; })()");
  const orgCard = () => js("document.querySelector('[role=dialog][aria-label=Organization]')?.textContent ?? ''");
  const menu = async (label) => { await js(`document.querySelector('aside nav button:nth-child(${label})').click()`); await pause(400); };
  const block = await orgBlock();
  const leftOfSearch = () => js("(() => { const a = document.querySelector('[data-org]')?.getBoundingClientRect(); const b = [...document.querySelectorAll('input[placeholder^=Search]')].find((i) => i.offsetParent)?.getBoundingClientRect(); return !!a && !!b && a.right <= b.left && Math.abs((a.top + a.bottom) - (b.top + b.bottom)) < 6; })()");
  check("the organization sits left of the search box, not in a strip above the list", block && block.label.startsWith("Acme Clinic, Team plan") && !(await text()).includes("seats used") && await leftOfSearch() && !(await js("!!document.querySelector('aside [data-org]')")));
  await menu(2);
  check("and stays there on the other Manage pages", await leftOfSearch());
  await menu(1);
  await shot("86-org-collapsed");
  await js("document.querySelector('[data-org]').click()");
  await pause(400);
  await shot("87-org-card");
  await clickText("button", "Manage billing");
  check("Manage billing opens the browser, with no address to paste", (await tauri("plugin:opener|open_url")) === 1 && !(await js("!!document.querySelector('[aria-label=\\\"Billing address\\\"]')")));

  for (const appearance of ["light", "dark"]) {
    await open({ desktop: true, org: true, role: "owner", appearance }, 1040, 640);
    await clickText("button.app-tab", "Manage");
    await pause(600);
    check(`pointing at it names the organization (${appearance})`, (await orgBlock()).text.includes("Acme Clinic") && (await orgBlock()).text.includes("Team \u00b7"));
    await shot(`88-org-menu-${appearance}`);
    await js("document.querySelector('[data-org]').click()");
    await pause(400);
    check(`its card is readable (${appearance})`, (await orgCard()).includes("Manage billing") && !(await faint()).length);
    await shot(`89-org-menu-card-${appearance}`);
    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    await pause(300);
    check(`Escape closes it (${appearance})`, !(await orgCard()));
  }

  for (const [who, extra, words] of [["with no subscription there is no billing button", { role: "owner", unbilled: true }, ""],
    ["an admin is told who handles billing", { role: "admin" }, "The creator manages billing."]]) {
    await open({ desktop: true, org: true, ...extra }, 1040, 640);
    await clickText("button.app-tab", "Manage");
    await pause(600);
    await js("document.querySelector('[data-org]').click()");
    await pause(400);
    const card = await orgCard();
    check(who, card.includes("Acme Clinic") && !card.includes("Manage billing") && card.includes(words));
  }

  // 0.1.20 and older announce themselves on one shared channel, so the first organization's newer apps join it too.
  for (const firstOrg of [true, false]) {
    await open({ desktop: true, org: true, role: "owner", firstOrg }, 1040, 640);
    await pause(600);
    const topics = await js(`(window.__subs || []).map((s) => s.topic).filter((t) => t.includes("office-presence"))`);
    const own = topics.some((t) => t.startsWith("realtime:office-presence:"));
    const shared = topics.includes("realtime:office-presence");
    check(firstOrg ? "the first organization also sees people on the older app" : "other organizations stay on their own channel",
      own && shared === firstOrg && (await js("!!document.querySelector('button[data-chat] .bg-emerald-500')")) === firstOrg);
  }
},
"organizations": async () => {
  // ---- Shout support, and the developer's view of every organization ------------------------------
  const sentTo = (to) => calls.filter((c) => c.path === "/rest/v1/notifications" && c.method === "POST").flatMap((c) => [].concat(c.body)).filter((r) => r.recipient_id === to);
  const messageBox = () => js("(() => { const i = document.querySelector('[aria-label=Message]'); return i && { off: i.disabled, hint: i.placeholder }; })()");

  for (const appearance of ["light", "dark"]) {
    await open({ desktop: true, org: true, role: "owner", support: true, appearance }, 1040, 640);
    check(`support is pinned above the chats (${appearance})`, await js("document.querySelector('button[data-chat]').textContent.includes('Shout support')"));
    await clickText("button[data-chat]", "Shout support");
    const box = await messageBox();
    check(`support can be shouted while offline (${appearance})`, box && !box.off && box.hint === "Type a message");
    check(`and the chat says who it is (${appearance})`, await hasIn("header h2", "Jordan Mercado") && await hasIn("header button", "Shout support"));
    await shot(`90-support-chat-${appearance}`);
    await js("document.querySelector('[title=\"Account menu\"]').click()");
    await pause(400);
    await clickText("button[role=menuitem]", "Shout support");
    await type("[aria-label='Message to support']", "The list will not upload");
    check(`the support box is readable (${appearance})`, !(await faint()).length);
    await shot(`91-support-dialog-${appearance}`);
    await clickText("[role=dialog] button", "Shout");
    check(`a shout to support is sent to the developer (${appearance})`, sentTo(DEV).length === 1 && sentTo(DEV)[0].message === "The list will not upload" && !sentTo(DEV)[0].group_id);
  }

  await open({ desktop: true, org: true, role: "receiver", support: true }, 1040, 640);
  await js("document.querySelector('[title=\"Account menu\"]').click()");
  await pause(400);
  check("receivers can reach support too", await hasIn("button[role=menuitem]", "Shout support"));

  await open({ desktop: true, org: true, role: "owner" }, 1040, 640);
  check("with no support set up, nothing is shown", !(await hasIn("button[data-chat]", "Shout support")));

  await open({ desktop: true, alert: true, org: true, role: "receiver", support: true, fromSupport: true }, 520, 420);
  await pause(600);
  check("a reply from support pops up with their name", await hasIn("h2", "Jordan Mercado") && await hasIn("p", "Shout support"));
  await shot("92-support-popup");

  await open({ desktop: true, org: true, role: "owner", admin: true }, 1040, 640);
  await clickText("button.app-tab", "Manage");
  await clickText("nav button", "Members");
  const moreFor = async (name) => { await js(`document.querySelector('[aria-label="More actions for ${name}"]').click()`); await pause(400); };
  await shot("98-members-creator");
  await moreFor("Cara Lim");
  await clickText("[role=menuitem]", "Make creator");
  check("handing over asks first", !asked("manage-members", "set_creator").length && await hasIn("[role=dialog] p", "You become an admin."));
  await clickText("[role=dialog] button", "Make creator");
  check("a creator hands over to an admin", asked("manage-members", "set_creator")[0]?.body.user_id === CARA);
  check("a creator sees no Organizations", !(await hasIn("nav button", "Organizations")));

  for (const appearance of ["light", "dark"]) {
    await open({ desktop: true, multi: true, role: "developer", appearance }, 1040, 640);
    check(`another organization's person is listed once spoken to, with its name (${appearance})`,
      await hasIn("button[data-chat]", "Ana Cruz") && await hasIn("button[data-chat]", "Acme Clinic") && !(await hasIn("button[data-chat]", "Ben Reyes")));
    await shot(`93-dev-chats-${appearance}`);
    await clickText("button.app-tab", "Manage");
    await clickText("nav button", "Organizations");
    await pause(400);
    check(`every organization is listed (${appearance})`, await hasIn("[data-organizations] tr", "Acme Clinic") && await hasIn("[data-organizations] tr", "No creator yet"));
    check(`the list is readable (${appearance})`, !(await faint()).length && !(await barriers()).length);
    await shot(`94-organizations-${appearance}`);

    await clickText("[data-organizations] tbody button", "Acme Clinic");
    await pause(400);
    const moreFor = async (name) => { await js(`document.querySelector('[aria-label="More actions for ${name}"]').click()`); await pause(400); };
    check(`its people, one line each (${appearance})`, await hasIn("tbody tr", "Ben Reyes") && await js("[...document.querySelectorAll('[data-organizations] tbody tr')].every((tr) => tr.getBoundingClientRect().height < 70)"));
    await js("[...document.querySelectorAll('[aria-label^=\\'More actions for\\']')].at(-1).click()");
    await pause(400);
    check(`the last row's menu stays inside the window (${appearance})`, await js("(() => { const m = document.querySelector('[role=menu]').getBoundingClientRect(); return m.top >= 0 && m.bottom <= innerHeight && m.right <= innerWidth; })()"));
    await key("Escape");
    check(`Escape closes it (${appearance})`, await js("!document.querySelector('[role=menu]')"));
    await moreFor("Ben Reyes");
    check(`with the developer's actions (${appearance})`, await hasIn("[role=menuitem]", "Make creator") && await hasIn("[role=menuitem]", "Move to")
      && await js("!!document.querySelector('[aria-label=\\'Shout Ben Reyes\\']')"));
    check(`the menu is readable (${appearance})`, !(await faint()).length && !(await barriers()).length);
    await shot(`95-organization-menu-${appearance}`);
    await key("Escape");
    await js("document.querySelector('[data-organizations] tbody [role=combobox]').click()");
    await pause(400);
    check(`the role dropdown is readable (${appearance})`, await hasIn("[role=option]", "sender") && !(await faint()).length && !(await barriers()).length);
    await shot(`95-organization-role-${appearance}`);
    await key("Escape");
    check(`people are readable (${appearance})`, !(await faint()).length && !(await barriers()).length);
    await shot(`95-organization-people-${appearance}`);

    await js("document.querySelector('[aria-label=\\'Edit Ben Reyes\\']').click()");
    await pause(400);
    await type("[aria-label='Edit department']", "Pharmacy");
    check(`editing a name and department is readable (${appearance})`, !(await faint()).length && !(await barriers()).length);
    await clickText("[role=dialog] button", "Save");
    check(`and is saved (${appearance})`, calls.some((c) => c.method === "PATCH" && c.path === "/rest/v1/profiles" && c.body.department === "Pharmacy"));

    await clickText("[data-organizations] button", "Groups");
    check(`its groups can be managed (${appearance})`, await hasIn("[data-organizations] button", "Front Desk") && !(await faint()).length && !(await barriers()).length);
    await shot(`98-organization-groups-${appearance}`);
    await type("[aria-label='New group name']", "Night shift");
    await js("document.querySelector('[aria-label=\\'Create group\\']').click()");
    await pause(500);
    check(`a group is added to that organization (${appearance})`, calls.some((c) => c.method === "POST" && c.path === "/rest/v1/groups" && [].concat(c.body)[0].org_id === ACME));
    await js("[...document.querySelectorAll('[data-organizations] label')].find((l) => l.textContent.includes('Cara Lim')).querySelector('input').click()");
    await pause(500);
    check(`and someone is added to it (${appearance})`, calls.some((c) => c.method === "POST" && c.path === "/rest/v1/group_members"));

    await clickText("[data-organizations] button", "Messages");
    check(`messages are not read until asked (${appearance})`, !asked("dev-admin", "read_log").length);
    await clickText("button", "Read messages (recorded)");
    check(`and then they are (${appearance})`, asked("dev-admin", "read_log").length === 1 && await hasIn("[data-conversations] button", "Ana Cruz"));
    await shot(`96-organization-messages-${appearance}`);

    await clickText("[data-organizations] button", "Settings");
    const saveOff = () => js("[...document.querySelectorAll('[data-organizations] button')].find((b) => b.textContent.trim() === 'Save').disabled");
    check(`there is nothing to save until something changes (${appearance})`, await saveOff());
    check(`settings are readable (${appearance})`, !(await faint()).length && !(await barriers()).length);
    await shot(`97-organization-settings-${appearance}`);
    await clickText("[data-organizations] button", "Suspend");
    await clickText("[role=dialog] button", "Suspend them");
    check(`suspending (${appearance})`, asked("dev-admin", "suspend")[0]?.body.on === true && await hasIn("[data-organizations] span", "suspended"));
    await clickText("[data-organizations] button", "Delete…");
    check(`delete waits for the name (${appearance})`, await js("[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Delete').disabled"));
    await type("[aria-label='Organization name, to confirm']", "Acme Clinic");
    await clickText("[role=dialog] button", "Delete");
    check(`deleting sends the typed name (${appearance})`, asked("dev-admin", "delete")[0]?.body.confirm === "Acme Clinic");
  }

  await clickText("[data-organizations] button", "New organization");
  await type("[aria-label='Organization name']", "Gamma Vet");
  await type("[aria-label=\"Creator's full name\"]", "Gil Reyes");
  await type("[aria-label=\"Creator's username\"]", "gil");
  await clickText("[role=dialog] button", "Create");
  check("a new organization shows its creator's password once", asked("dev-admin", "create")[0]?.body.username === "gil" && await hasIn("[data-password]", "Kite-4821-Pond"));
  await key("Escape");
  check("which Escape does not throw away", await hasIn("[data-password]", "Kite-4821-Pond"));
  await clickText("[role=dialog] button", "I've saved it");
  await clickText("[data-organizations] button", "Activity");
  check("what the developer did is listed", await hasIn("[role=dialog] td", "read messages"));
  await key("Escape");
  await clickText("[data-organizations] tbody button", "Acme Clinic");
  await pause(400);
  await js("document.querySelector('[aria-label=\\'Shout Cara Lim\\']').click()");
  await pause(800);
  const box = await messageBox();
  check("Shout opens that person's chat, online or not", await hasIn("header h2", "Cara Lim") && box && !box.off);
  await type("[aria-label=Message]", "Hello from support");
  await js("document.querySelector('[aria-label=Message]').focus()");
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await pause(900);
  check("and it goes to them", sentTo(CARA).length === 1);
},
"dev-by-org": async () => {
  // ---- The Dev tools, separated by organization ---------------------------------------------------
  const dev = async (appearance) => {
    await open({ desktop: true, multi: true, role: "developer", support: true, appearance }, 1040, 640);
    await clickText("header button", "Manage");
    await pause(800);
    await clickText("aside button", "Dev");
    await clickText("[role=tab]", "Releases");
  };
  const headings = () => js("[...document.querySelectorAll('[data-org-group]')].map((g) => g.getAttribute('data-org-group')).join(', ')");
  const rowsText = () => js("[...document.querySelectorAll('.console tbody td:first-child')].map((c) => c.textContent.trim()).join(', ')");
  const pick = async (name) => {
    await js("document.querySelector('.console [aria-label=Organization]').click()");
    await pause(300);
    await clickText("[role=option]", name);
  };
  const patched = (table) => calls.filter((c) => c.method === "PATCH" && c.path === `/rest/v1/${table}`);

  for (const appearance of ["light", "dark"]) {
    await dev(appearance);
    check(`each organization has its heading, the developer's own first (${appearance})`, (await headings()) === "Shout team, Acme Clinic");
    check(`with its own counts (${appearance})`, await hasIn("[data-org-group] th", "3 · ") && await hasIn("[data-org-group] th", "2 online"));
    check(`people in another organization show as online (${appearance})`, await js("[...document.querySelectorAll('.console tbody tr')].find((r) => r.textContent.includes('Ana Cruz'))?.textContent.includes('● online')"));
    check(`without announcing the developer there (${appearance})`, await js(`(window.__tracked || []).every((t) => !t.endsWith("${ACME}"))`));
    check(`the grouped list is readable (${appearance})`, !(await faint()).length && !(await barriers()).length);
    await shot(`95-dev-organizations-${appearance}`);
  }

  await clickText("[data-org-group] th button", "Acme Clinic");
  check("a heading folds its people away", !(await rowsText()).includes("Ana Cruz") && (await rowsText()).includes("Riza Santos"));
  await type("[aria-label='Search people'], .console input[placeholder='Search people']", "Ana");
  check("a search looks inside folded ones", (await rowsText()) === "Ana Cruz");
  await type(".console input[placeholder='Search people']", "");
  await clickText("[data-org-group] th button", "Acme Clinic");

  await pick("Acme Clinic");
  check("picking one shows only its people, with no headings", !(await headings()) && !(await rowsText()).includes("Riza Santos") && await hasIn(".console button", "All 3"));
  check("and counts only theirs as online", await hasIn(".console button", "2 online"));
  await shot("96-dev-one-organization");
  const globalPushes = patched("app_update").length;
  await clickText(".console button", "Push update");
  check("the push says who it reaches", await hasIn("[role=dialog] h2", "Acme Clinic"));
  await clickText("[role=dialog] button", "Push");
  check("and reaches only them", patched("organizations").at(-1)?.body.pushed_at && patched("app_update").length === globalPushes && (await text()).includes("Pushed to open apps in Acme Clinic"));

  await clickText("[role=tab]", "Broadcast");
  check("broadcast says only they see it", await hasIn(".console h2", "only Acme Clinic sees this"));
  await js("document.querySelectorAll('.console input[name=own-message]')[1].click()");
  await type("#header-message", "Acme town hall at 3");
  await clickText(".console button", "Save");
  check("a message for one organization is saved on it", patched("organizations").at(-1)?.body.header_message === "Acme town hall at 3" && !patched("header_message").length);
  await js("document.querySelector('.console input[name=theme][value=christmas]').click()");
  await clickText(".console button", "Apply");
  check("and so is a theme", patched("organizations").at(-1)?.body.theme_key === "christmas" && !patched("app_theme").length);
  await shot("97-dev-broadcast-one");
  await pick("All organizations");
  check("organizations with their own are listed", await hasIn("[data-overrides] li", "Acme town hall at 3") && await hasIn("[data-overrides] li", "Christmas"));
  await shot("98-dev-broadcast-all");
  await clickText("[data-overrides] button", "Reset");
  check("and can be put back to everyone's", patched("organizations").at(-1)?.body.header_message === null && !(await hasIn("[data-overrides] li", "Acme")));

  await clickText("[role=tab]", "Requests");
  await pause(400);
  check("each request says whose it is", await hasIn("[data-request]", "Acme Clinic"));
  await clickText("[role=tab]", "Connection");
  check("who is online is split by organization", await hasIn(".console section p", "Acme Clinic · 2"));
  await clickText("[role=tab]", "Test");
  await js("document.querySelector('.console [aria-label=Recipient]').click()");
  await pause(300);
  check("a test recipient says whose they are", await hasIn("[role=option]", "Ana Cruz · Acme Clinic"));
  await key("Escape");
  await clickText("[role=tab]", "Device");
  check("this computer's own page has no picker", !(await js("!!document.querySelector('.console [aria-label=Organization]')")));
  await clickText("[role=tab]", "Releases");

  // An app follows its organization's own message and theme, and its own push.
  await open({ desktop: true, org: true, role: "receiver", header: "For everyone", orgOwn: { header_message: "Only for Acme", theme_key: "christmas" } }, 900, 639);
  await pause(900);
  check("an organization's own message and theme are shown", (await text()).includes("Only for Acme") && !(await text()).includes("For everyone")
    && await js("document.documentElement.dataset.theme === 'christmas'"));
  const asked0 = await tauri("plugin:updater|check");
  await js(`(() => { for (const s of window.__subs || []) { const i = s.changes.findIndex((c) => c.table === "organizations"); if (i >= 0) s.send([null, null, s.topic, "postgres_changes", { ids: [i + 1], data: { type: "UPDATE", schema: "public", table: "organizations", record: { id: "${uid(60)}", plan_key: "team", pushed_at: new Date().toISOString() }, old_record: {}, columns: [], commit_timestamp: new Date().toISOString() } }]); } })()`);
  await pause(700);
  check("a push to its organization makes it look", (await tauri("plugin:updater|check")) === asked0 + 1);
  await open({ desktop: true, org: true, role: "receiver", header: "For everyone", orgOwn: { header_message: "" } }, 900, 639);
  await pause(900);
  check("an organization can be shown no message at all", !(await text()).includes("For everyone"));
},
"invite-code": async () => {
  // ---- The creator's tab ---------------------------------------------------
  const code = () => js("document.querySelector('[data-code]')?.textContent.trim() ?? ''");
  const until = () => js("document.querySelector('[data-until]')?.textContent ?? ''");
  const sentLast = (action) => asked("manage-members", action).at(-1)?.body;
  const days = (at) => Math.round((Date.parse(at) - Date.now()) / 86_400_000);
  const choose = async (label, option) => {
    await js(`document.querySelector('[aria-label="${label}"]').click()`);
    await pause(300);
    await clickText("[role=option]", option);
  };
  const openCodeTab = async (o) => {
    await open({ desktop: true, org: true, role: "owner", ...o }, 1040, 640);
    await js("navigator.clipboard.writeText = async (t) => { window.__copied = t; }");
    await clickText("button.app-tab", "Manage");
    await clickText("nav button", "Members");
    await clickText("button", "Add people");
    await clickText("[role=tab]", "Invite code");
    await pause(500);
  };
  for (const appearance of ["light", "dark"]) {
    await openCodeTab({ appearance });
    check(`two ways to add people (${appearance})`, await js("document.querySelectorAll('[aria-label=\"Ways to add people\"] [role=tab]').length === 2 && !document.querySelector('[aria-label=Steps]')"));
    check(`with no code yet, it offers to make one (${appearance})`, await hasIn("[data-invite] button", "Make code") && !(await faint()).length && !(await barriers()).length);
    await shot(`d1-invite-none-${appearance}`);
    await clickText("[data-invite] button", "Make code");
    await pause(500);
    check(`a code is made, for 7 days unless you say (${appearance})`, (await code()) === "7KQ2-M9XD" && days(sentLast("invite_new").expires_at) === 7 && (await until()).startsWith("Works until"));
    check(`and is readable (${appearance})`, !(await faint()).length && !(await barriers()).length);
    await shot(`d2-invite-code-${appearance}`);
  }
  await clickText("[data-invite] button", "Copy message");
  check("the message to send has the download and the code", await js("window.__copied.includes('releases/latest') && window.__copied.includes('Join with a code') && window.__copied.includes('7KQ2-M9XD')"));
  await clickText("[data-invite] button", "Copy code");
  check("or just the code", await js("window.__copied === '7KQ2-M9XD'"));
  await choose("Change how long it works", "No end date");
  check("its end can be taken away", sentLast("invite_expiry")?.expires_at === null && (await until()) === "Works until you turn it off");
  await choose("Change how long it works", "Pick a date");
  const day = new Date(Date.now() + 20 * 86_400_000);
  const picked = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  await type("[data-invite] input[aria-label='Last day']", picked);
  await clickText("[data-invite] button", "Set");
  await pause(400);
  check("or set to a day, to the end of it", new Date(sentLast("invite_expiry").expires_at).getDate() === day.getDate() && new Date(sentLast("invite_expiry").expires_at).getHours() === 23);
  await clickText("nav button", "Users");
  await clickText("nav button", "Members");
  check("the tab stays after looking elsewhere", (await code()) === "7KQ2-M9XD");
  // Someone joins: the server pushes their row, and the list reads again.
  const maria = { id: uid(90), full_name: "Maria Santos", role: "receiver", department: "Unassigned", email: "maria@shout.com", username: "maria", avatar_url: null, org_id: uid(60) };
  world.users.push(maria);
  scenario.invite = { ...scenario.invite, joined: [{ id: maria.id, full_name: maria.full_name, username: maria.username, at: iso(0) }] };
  await js(`(() => {
    for (const s of window.__subs || []) {
      // Only the people list's listener: the real server keeps my own profile's to my own row.
      const ids = s.changes.map((c, i) => [c, i + 1]).filter(([c]) => c.table === "profiles" && !(c.filter || "").startsWith("id=")).map(([, i]) => i);
      if (ids.length) s.send([null, null, s.topic, "postgres_changes", { ids, data: { type: "UPDATE", schema: "public", table: "profiles", record: ${JSON.stringify(maria)}, old_record: {}, columns: [], commit_timestamp: new Date().toISOString() } }]);
    }
  })()`);
  await pause(900);
  check("whoever joins is listed", await hasIn("[data-joined]", "maria") && await hasIn("[data-joined]", "today") && (await text()).toUpperCase().includes("JOINED WITH A CODE (1)"));
  await shot("d3-invite-joined-dark");
  await clickText("[data-invite] button", "New code");
  check("a new code asks first", await hasIn("[role=dialog] p", "The old code stops working") && asked("manage-members", "invite_new").length === 1);
  await clickText("[role=dialog] button", "Make new code");
  await pause(500);
  check("and replaces the old one", (await code()) === "NEWC-2345" && await js("!document.querySelector('[role=dialog]')"));
  await clickText("[data-invite] button", "Turn off");
  await clickText("[role=dialog] button", "Turn off");
  await pause(500);
  check("turned off, there is no code again", !(await code()) && await hasIn("[data-invite] button", "Make code") && asked("manage-members", "invite_off").length === 1);
  await clickText("[role=tab]", "Add a list");
  check("and the list is still one click away", await js("!!document.querySelector('[data-drop]') && !!document.querySelector('[aria-label=Steps]')"));

  await openCodeTab({ appearance: "light", orgOwn: { seat_limit_override: 1 }, invite: { code: "7KQ2M9XD", expires_at: iso(60), joined: [] } });
  check("an ended code says so and is not copied", (await until()).startsWith("Ended") && await js("[...document.querySelectorAll('[data-invite] button')].find((b) => b.textContent.includes('Copy message')).disabled"));
  check("a full organization says so", (await text()).includes("No free seats"));
  await shot("d4-invite-ended-light");

  // ---- Joining, from the sign-in page --------------------------------------
  const send = async () => { await js("document.querySelector('.join form').requestSubmit()"); await pause(500); };
  const errorOn = (name) => js(`document.querySelector('.join [data-error="${name}"]')?.textContent ?? ""`);
  const sent = (action) => asked("join-org", action);
  const heading = () => js("document.querySelector('.join h1')?.textContent.trim() ?? ''");
  const fits = () => js("(() => { const f = document.querySelector('.join').getBoundingClientRect(); return f.top >= 0 && f.bottom <= innerHeight && f.width === 360; })()");
  for (const appearance of ["light", "dark"]) {
    await open({ signedOut: true, desktop: true, appearance }, 1040, 640);
    check(`sign-in offers both ways in, on one line (${appearance})`, await js("(() => { const b = [...document.querySelectorAll('form button')].filter((x) => /Join with a code|Create an organization/.test(x.textContent)).map((x) => x.getBoundingClientRect().top); return b.length === 2 && Math.abs(b[0] - b[1]) < 2; })()"));
    await shot(`d5-sign-in-links-${appearance}`);
    await clickText("button", "Join with a code");
    await pause(400);
    check(`joining starts with the code, in the same card (${appearance})`, (await heading()) === "Join your team" && await js("document.activeElement.id === 'join-code'") && await fits() && !!(await js("!!document.querySelector('.login-brand')")));
    check(`and is readable (${appearance})`, !(await faint()).length);
    await shot(`d6-join-code-${appearance}`);
    await send();
    check(`no code is explained without asking the server (${appearance})`, (await errorOn("code")) === "Enter the 8-character code." && !sent("check").length);
    await type("#join-code", "zzzz-zzzz");
    await send();
    check(`a wrong one says what to do (${appearance})`, (await errorOn("code")).includes("Ask your admin") && (await heading()) === "Join your team");
    await type("#join-code", " 7kq2-m9xd ");
    await send();
    check(`a right one names the team (${appearance})`, (await heading()) === "Join Acme Trading" && sent("check").at(-1).body.code === "7KQ2M9XD" && await js("document.activeElement.id === 'join-full_name'"));
    await type("#join-full_name", "Maria Santos");
    check(`the username is suggested from the name (${appearance})`, await js("document.querySelector('#join-username').value === 'maria'"));
    await shot(`d7-join-login-${appearance}`);
    await type("#join-username", "ana");
    await type("#join-full_name", "Maria B. Santos");
    check(`until they write their own (${appearance})`, await js("document.querySelector('#join-username').value === 'ana'"));
    await type("#join-password", "short");
    await send();
    check(`a short password is refused before sending (${appearance})`, !!(await errorOn("password")) && !sent("join").length && await fits());
    await type("#join-password", "long-enough-1");
    await send();
    check(`a taken username shows on its box (${appearance})`, (await errorOn("username")).includes("taken"));
    check(`with everything still readable (${appearance})`, !(await faint()).length);
    await shot(`d8-join-errors-${appearance}`);
  }
  await clickText(".join button", "Back");
  check("back keeps the code", await js("document.querySelector('#join-code').value.trim() === '7kq2-m9xd'"));
  await send();
  await type("#join-username", "maria");
  await send();
  await pause(900);
  const made = sent("join").at(-1).body;
  check("joining sends it all, tidied", made.code === "7KQ2M9XD" && made.username === "maria" && made.full_name === "Maria B. Santos" && made.password === "long-enough-1");
  check("and signs them straight in", await js("!!document.querySelector('header [title=\"Account menu\"]') && !document.querySelector('.join')"));
  check("remembering the username, not the password", await js("localStorage.getItem('shout.rememberedEmail') === 'maria' && !Object.values(localStorage).some((v) => v.includes('long-enough-1'))"));

  await open({ signedOut: true, desktop: true, badPassword: true }, 1040, 640);
  await clickText("button", "Join with a code");
  await pause(400);
  await type("#join-code", "7KQ2M9XD");
  await send();
  await type("#join-full_name", "Maria Santos");
  await type("#join-password", "long-enough-1");
  await send();
  await pause(900);
  check("if signing in fails after joining, the sign-in page takes over", await js("document.querySelector('#signin-username')?.value === 'maria'") && (await text()).includes("Your account is ready. Sign in."));
  await shot("d9-join-ready-light");
  await clickText("button", "Join with a code");
  await pause(400);
  await clickText(".join button", "Back");
  await pause(400);
  check("and back from the code goes to sign-in", await js("!!document.querySelector('#signin-username') && !document.querySelector('.join')"));
},
"people": async () => {
  // ---- Add people, in three steps ----------------------------------------
  // Whether the empty message sits in the middle of what holds it.
  const centred = (holder) => js(`(() => { const h = [...document.querySelectorAll(${JSON.stringify(holder)})].find((e) => e.offsetParent); const m = h && [...h.querySelectorAll('[data-empty]')].find((e) => e.offsetParent); if (!m) return false; const a = h.getBoundingClientRect(), r = [...m.children].map((c) => c.getBoundingClientRect()); const top = Math.min(...r.map((c) => c.top)), bottom = Math.max(...r.map((c) => c.bottom)), b = m.getBoundingClientRect(); return Math.abs((a.left + a.right) / 2 - (b.left + b.right) / 2) < 24 && Math.abs((a.top + a.bottom) / 2 - (top + bottom) / 2) < 40; })()`);
  const drafts = () => js("document.querySelectorAll('[data-draft]').length");
  const passwords = () => js("document.querySelectorAll('[data-password]').length");
  for (const appearance of ["light", "dark"]) {
    await open({ desktop: true, org: true, role: "owner", appearance }, 1040, 640);
    await js("navigator.clipboard.writeText = async (t) => { window.__copied = t; }");
    await clickText("button.app-tab", "Manage");
    await clickText("nav button", "Members");
    await clickText("button", "Add people");
    const next = () => js("[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Check names').disabled");
    check(`with no names there is nothing to check (${appearance})`, await next());
    check(`adding people is readable (${appearance})`, !(await faint()).length && !(await barriers()).length);
    await shot(`a1-add-names-${appearance}`);
    await js("(() => { const dt = new DataTransfer(); dt.items.add(new File(['Name,Role\\nGil Reyes,sender\\nMaria Santos,,Pharmacy'], 'staff.csv', { type: 'text/csv' })); for (const type of ['dragover', 'drop']) document.querySelector('[data-drop]').dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true })); })()");
    await pause(600);
    check(`a dropped list is read (${appearance})`, (await text()).includes("2 names added from staff.csv"));
    await type("[aria-label='Names, one per line']", "Nina Cruz\nAna Cruz");
    check(`and typed names are counted with it (${appearance})`, (await text()).includes("4 names"));
    await clickText("button", "Check names");
    await pause(600);
    check(`all of them are there to check (${appearance})`, (await drafts()) === 4);
    check(`checking is readable (${appearance})`, !(await faint()).length && !(await barriers()).length);
    await shot(`a2-check-${appearance}`);
    await clickText("nav button", "Users");
    await clickText("nav button", "Members");
    check(`the list is still there after looking elsewhere (${appearance})`, (await drafts()) === 4);
    await clickText("button", "Create 4 accounts");
    await pause(600);
    check(`their sign-ins are shown (${appearance})`, (await passwords()) === 4 && asked("manage-members", "create")[0]?.body.members.length === 4);
    check(`and are readable (${appearance})`, !(await faint()).length && !(await barriers()).length);
    await shot(`a3-sign-ins-${appearance}`);
    await clickText("nav button", "Users");
    await clickText("nav button", "Members");
    check(`the passwords are not lost by looking elsewhere (${appearance})`, (await passwords()) === 4);
    await clickText("button", "Done");
    check(`closing before taking them asks (${appearance})`, await hasIn("[role=dialog] p", "can't be shown again"));
    await clickText("[role=dialog] button", "Go back");
    await clickText("button", "Copy all");
    check(`they can all be copied (${appearance})`, await js("(window.__copied || '').split('\\n').length === 4 && window.__copied.includes('Kite-1000-Pond')"));
    await clickText("button", "Done");
    check(`and then it closes, with nothing left behind (${appearance})`, (await passwords()) === 0 && await hasIn("button", "Add people") && !(await hasIn("button", "New sign-ins")));
  }

  // each new account turns up in the people list before the server has answered for the whole batch
  await open({ desktop: true, org: true, role: "owner" }, 1040, 640);
  await clickText("button.app-tab", "Manage");
  await clickText("nav button", "Members");
  await clickText("button", "Add people");
  await type("[aria-label='Names, one per line']", "Gil Reyes\nMaria Santos\nNina Cruz");
  await clickText("button", "Check names");
  await pause(600);
  check("the role dropdowns have room between them", await js("(() => { const boxes = [...document.querySelectorAll('[data-draft] [role=combobox]')].map((e) => e.getBoundingClientRect()); return boxes.length === 3 && boxes.every((b, i) => !i || b.top - boxes[i - 1].bottom >= 8); })()"));
  const listed = await js("[...document.querySelectorAll('[data-draft] [aria-label=Username]')].map((i) => i.value)");
  scenario.stall = "/functions/v1/manage-members";
  await clickText("button", "Create 3 accounts");
  const arrived = listed.map((username, i) => ({ ...world.users[1], id: uid(30 + i), username, full_name: `New ${i}`, org_id: ACME, role: "receiver" }));
  for (const record of arrived) {
    await js(`(() => { for (const s of window.__subs || []) { const ids = s.changes.map((c, i) => [c, i + 1]).filter(([c]) => c.table === "profiles").map(([, i]) => i); if (ids.length) s.send([null, null, s.topic, "postgres_changes", { ids, data: { type: "INSERT", schema: "public", table: "profiles", record: ${JSON.stringify(record)}, old_record: {}, columns: [], commit_timestamp: new Date().toISOString() } }]); } })()`);
  }
  await pause(600);
  check("while they are being made, the new accounts are not called duplicates", (await drafts()) === 3 && await js("!!document.querySelector('[data-draft]')") && !(await text()).includes("Already in this organization") && !(await text()).includes("to fix"));

  // ---- Remember me -------------------------------------------------------
  const vault = () => js("localStorage.getItem('test-vault')");
  const tick = "input[type=checkbox]";
  for (const appearance of ["light", "dark"]) {
    await open({ desktop: true, signedOut: true, appearance }, 1040, 640);
    check(`the password is kept only when asked for (${appearance})`, await js(`!!document.querySelector('${tick}') && !document.querySelector('${tick}').checked`));
    await shot(`b1-sign-in-${appearance}`);
  }
  const submit = () => js("document.querySelector('form button[type=submit]').click()");
  await type("#signin-username", "riza");
  await type("#signin-password", "a-typed-password");
  await js(`document.querySelector('${tick}').click()`);
  await submit();
  await pause(900);
  check("ticked, a good sign-in saves it with Windows", (await vault())?.includes("a-typed-password") && !(await js("Object.values(localStorage).filter((v) => v !== localStorage.getItem('test-vault')).join().includes('a-typed-password')")));
  await open({ desktop: true, signedOut: true, vault: true }, 1040, 640);
  check("next time both boxes are filled", await js(`document.querySelector('#signin-username').value === 'riza' && document.querySelector('#signin-password').value === 'kept-by-windows' && document.querySelector('${tick}').checked`));
  check("and nothing signs in by itself", !calls.some((c) => c.path === "/auth/v1/token"));
  await js(`document.querySelector('${tick}').click()`);
  await submit();
  await pause(900);
  check("unticked, it is removed", (await vault()) === "{}");
  await open({ desktop: true, signedOut: true, vault: true, badPassword: true }, 1040, 640);
  await submit();
  await pause(900);
  check("a saved password that no longer works is thrown away", await js("document.querySelector('#signin-password').value === ''") && (await vault()) === "{}" && (await text()).includes("Wrong username or password."));
  // what was typed to sign in is what comes back, the whole of it
  await open({ desktop: true, signedOut: true }, 1040, 640);
  await type("#signin-username", "riza@example.test");
  await type("#signin-password", "a-typed-password");
  await js(`document.querySelector('${tick}').click()`);
  await submit();
  await pause(900);
  await js(`document.querySelector('[title="Account menu"]').click()`); await pause(300);
  await clickText("[role=menuitem]", "Sign out");
  await sleep(1200);
  check("an address typed in full is remembered in full, with its password", await js(`document.querySelector('#signin-username').value === 'riza@example.test' && document.querySelector('#signin-password').value === 'a-typed-password'`));
  await open({ signedOut: true }, 1040, 640);
  check("a browser is not offered to remember it", await js(`!document.querySelector('${tick}')`));

  // ---- Empty pages, toolbars, dropdowns -----------------------------------
  for (const appearance of ["light", "dark"]) {
    await open({ desktop: true, org: true, role: "owner", alone: true, appearance }, 1040, 640);
    check(`no chats yet: in the middle of the list (${appearance})`, await centred("[data-chats]"));
    await shot(`c1-no-chats-${appearance}`);
    await clickText("button.app-tab", "Manage");
    await clickText("nav button", "Audit log");
    await pause(500);
    check(`an empty audit log: in the middle of the page (${appearance})`, await centred("[data-conversations]") && (await text()).includes("Every shout sent here is listed"));
    check(`its search box keeps its width beside the tile (${appearance})`, await js("(() => { const input = document.querySelector('input[placeholder=\"Search messages or names\"]').getBoundingClientRect(); const tile = [...document.querySelectorAll('[data-org]')].find((e) => e.offsetParent).getBoundingClientRect(); return input.width > 260 && tile.right <= input.left; })()"));
    await shot(`c2-empty-audit-${appearance}`);
    await clickText("button", "table");
    check(`and the table's takes the room under its headings (${appearance})`, await js("(() => { const m = [...document.querySelectorAll('[data-empty]')].find((e) => e.offsetParent).getBoundingClientRect(); return m.height > 300 && innerHeight - m.bottom < 8; })()"));
    await clickText("button", "chats");

    await open({ desktop: true, multi: true, role: "developer", longOrg: true, appearance }, 1040, 640);
    await clickText("button.app-tab", "Manage");
    await clickText("nav button", "Dev");
    await pause(500);
    await js("document.querySelector('.console [aria-label=Organization]').click()");
    await pause(400);
    check(`a long list of organizations stays inside the window (${appearance})`, await js("(() => { const m = document.querySelector('[role=listbox]').getBoundingClientRect(); return m.left >= 0 && m.right <= innerWidth - 4; })()"));
    await shot(`c3-org-picker-${appearance}`);
    await key("Escape");
    await clickText("nav button", "Organizations");
    await pause(500);
    await clickText("button", "New organization");
    await type("[aria-label='Organization name']", "Gamma Vet");
    await type("[aria-label=\"Creator's full name\"]", "Gil Reyes");
    await type("[aria-label=\"Creator's username\"]", "gil");
    await shot(`c4-new-organization-${appearance}`);
    await clickText("[role=dialog] button", "Create");
    await pause(500);
    await shot(`c5-new-organization-ready-${appearance}`);
  }
},
"caching": async () => {
  // ---- Nothing loads again just because you came back, and what is pushed still shows ----------------
  // A change to any table, sent to whoever listens for it.
  const changed = (table, type, record) => js(`(() => {
    for (const s of window.__subs || []) {
      const ids = s.changes.map((c, i) => [c, i + 1]).filter(([c]) => c.table === ${JSON.stringify(table)}).map(([, i]) => i);
      if (ids.length) s.send([null, null, s.topic, "postgres_changes", { ids, data: { type: ${JSON.stringify(type)}, schema: "public", table: ${JSON.stringify(table)}, record: ${JSON.stringify(record)}, old_record: {}, columns: [], commit_timestamp: new Date().toISOString() } }]);
    }
  })()`);
  const shout = (id, message, from = ANA, to = ME) => ({ id, sender_id: from, recipient_id: to, message, status: "sent", batch_id: `b-${id}`, group_id: null, created_at: new Date().toISOString(), delivered_at: null, acknowledged_at: null });
  const gets = (path, has = "") => calls.filter((c) => c.method === "GET" && c.path === path && c.query.includes(has)).length;
  const seen = (selector) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.offsetParent)`;
  const scrollTo = async (element, top) => { await js(`(() => { const el = ${element}; el.scrollTop = ${top}; el.dispatchEvent(new Event("scroll")); })()`); await sleep(150); };
  const section = (name) => clickText("nav button", name);
  const view = (name) => clickText("button.app-tab", name);

  // ---- an organization, left and returned to
  await open({ desktop: true, multi: true, role: "developer" }, 1040, 640);
  for (let i = 30; i < 60; i++) world.users.push({ ...world.users.find((u) => u.id === BEN), id: uid(i), full_name: `Zed Person ${i}`, avatar_url: null });
  await view("Manage");
  await section("Organizations");
  await clickText("[data-organizations] tbody button", "Acme Clinic");
  const lists = () => asked("dev-admin", "list").length;
  const reads = () => gets("/rest/v1/profiles", `org_id=eq.${ACME}`);
  check("opening an organization reads it once", lists() === 1 && reads() === 1);
  const search = "[data-organizations] input[placeholder='Search people']";
  const found = () => js(`${seen(search)}?.value`);
  const people = seen("[data-organizations] .overflow-y-auto");
  await type(search, "Zed");
  await scrollTo(people, 200);
  await section("Users");
  await section("Organizations");
  check("coming back shows the same organization, search and place in the list", await hasIn("[data-organizations] h2", "Acme Clinic") && (await found()) === "Zed" && await js(`Math.abs(${people}.scrollTop - 200) < 2`));
  check("and nothing is read again", lists() === 1 && reads() === 1);
  await clickText("[data-organizations] button", "Groups");
  await type("[data-organizations] input[placeholder='Search groups']", "Front");
  await view("People");
  await view("Manage");
  check("so does the tab inside it, after a visit to the chats", (await js(`${seen("[data-organizations] input[placeholder='Search groups']")}?.value`)) === "Front");
  await clickText("[data-organizations] button", "People");
  check("and each of those tabs keeps its own", (await found()) === "Zed" && reads() === 1);

  // gone old while away
  await js("(() => { const now = Date.now.bind(Date); Date.now = () => now() + 6 * 60000; })()");
  await section("Users");
  await section("Organizations");
  await pause(600);
  check(`what has gone old is read again, once, with the screen as it was (${lists()}, ${reads()})`, lists() === 2 && reads() === 2 && (await found()) === "Zed");

  // pushed while it is open
  const newcomer = { ...world.users.find((u) => u.id === BEN), id: uid(65), full_name: "Zed Newcomer", avatar_url: null };
  world.users.push(newcomer);
  await changed("profiles", "INSERT", newcomer);
  await pause(500);
  check("someone who has just joined appears on the open organization, unasked", await hasIn("[data-organizations] tbody tr", "Zed Newcomer") && reads() === 2);
  await sleep(5300);
  await pause(300);
  check(`and the list of organizations is counted again, once (${lists()})`, lists() === 3);
  check("none of it is written to this computer", await js("Object.keys(localStorage).every((k) => !/dev:/.test(k)) && !Object.values(localStorage).some((v) => v.includes('Zed Person') || v.includes('Zed Newcomer'))"));

  // signing out
  await js(`document.querySelector('[title="Account menu"]').click()`); await pause(300);
  await clickText("[role=menuitem]", "Sign out");
  await sleep(1200);
  check("signing out leaves no names or messages behind", await js("!Object.values(localStorage).some((v) => v.includes('Ana Cruz') || v.includes('Message number'))"));
  await type('input[autocomplete="username"]', "riza@example.test");
  await type('[aria-label="Password"]', "secret");
  await js("document.querySelector('form').requestSubmit()"); await sleep(1800);
  const before = lists();
  await view("Manage");
  await section("Organizations");
  await pause(500);
  check("and the next sign-in starts afresh", lists() === before + 1 && !(await js(`!!${seen("[data-organizations] h2")}`)));

  // ---- the developer's tools
  await section("Dev");
  await clickText("[role=tab]", "Requests");
  await pause(400);
  const requests = gets("/rest/v1/feature_requests");
  await section("Users");
  await section("Dev");
  check("the requests are still there, not asked for again", await hasIn("[data-request]", "louder sound") && requests > 0 && gets("/rest/v1/feature_requests") === requests);

  // ---- chats
  await open({}, 1040, 640);
  await clickText("button[data-chat]", "Ana Cruz");
  const thread = seen("[data-thread]");
  await scrollTo(thread, 100);
  await view("Manage");
  await view("People");
  check("a chat left further up is where it was", await js(`Math.abs(${thread}.scrollTop - 100) < 2`));
  await scrollTo(thread, 100000);
  await view("Manage");
  const late = shout("n-away", "Arrived while you were away");
  world.notes.push(late);
  await push("INSERT", late);
  await pause(300);
  await view("People");
  check("a shout that came meanwhile is there on return, in view", (await text()).includes("Arrived while you were away") && await atBottom());

  // the server closes the live connection
  const joins = () => js("(window.__subs || []).filter((s) => s.topic.includes(':thread-')).length");
  const joined = await joins();
  await js(`(() => { for (const s of window.__subs || []) if (s.topic.includes(":thread-")) s.send([null, null, s.topic, "phx_close", {}]); })()`);
  world.notes.push(shout("n-down", "Sent while the line was down"));
  await sleep(4000);
  await pause(500);
  check(`a live connection the server closes is opened again (${joined} to ${await joins()})`, (await joins()) === joined + 1);
  check("and what was sent meanwhile is fetched", (await text()).includes("Sent while the line was down"));

  // ---- the audit log
  await open({}, 1040, 640);
  world.notes.length = 0;
  await view("Manage");
  await section("Audit log");
  await pause(600);
  check("an audit log with nothing in it", (await text()).includes("Every shout sent here is listed"));
  const first = shout("n-first", "The very first one");
  world.notes.push(first);
  await push("INSERT", first);
  await pause(500);
  check("shows the first shout as it is sent", (await text()).includes("The very first one"));
  await section("Users");
  const readLog = gets("/rest/v1/notifications");
  const next = shout("n-next", "And the one after it");
  world.notes.push(next);
  await push("INSERT", next);
  await pause(300);
  await section("Audit log");
  check("and has what came while another section was open, without reading again", (await text()).includes("And the one after it") && gets("/rest/v1/notifications") === readLog);

  // ---- someone deleted on the server leaves this computer too: their chat, and what was saved of it
  const deleteAna = () => { world.users = world.users.filter((u) => u.id !== ANA); world.notes = world.notes.filter((n) => n.sender_id !== ANA && n.recipient_id !== ANA); };
  const listed = async () => (await text()).includes("Ana Cruz");
  const saved = (words) => js(`Object.values(localStorage).some((v) => v.includes(${JSON.stringify(words)}))`);
  const developer = () => open({ desktop: true, multi: true, role: "developer" }, 1040, 640);

  await developer();
  check("a developer's list has the people of other organizations they have shouts with", await listed() && await saved("Message number"));
  await view("Manage");
  deleteAna();
  await view("People");
  await pause(600);
  check("deleted meanwhile, they are gone on coming back", !(await listed()));
  await restart();
  check("and nothing saved of them comes back", !(await listed()) && !(await saved("Message number")) && !(await saved("Ana Cruz")));

  await developer();
  deleteAna();
  await restart();
  await pause(600);
  check("deleted while the app was closed, they are gone at the next start", !(await listed()) && !(await saved("Message number")));

  await developer();
  await clickText("button", "Ana Cruz");
  deleteAna();
  await js(`(() => { for (const s of window.__subs || []) { const ids = s.changes.map((c, i) => [c, i + 1]).filter(([c]) => c.table === "profiles" && (c.event === "*" || c.event === "DELETE") && !c.filter).map(([, i]) => i); if (ids.length) s.send([null, null, s.topic, "postgres_changes", { ids, data: { type: "DELETE", schema: "public", table: "profiles", record: {}, old_record: { id: "${ANA}" }, columns: [], commit_timestamp: new Date().toISOString() } }]); } })()`);
  await sleep(800); // saving to this computer is delayed a moment
  check("deleted while their chat is open, it goes at once", !(await listed()) && (await text()).includes("Pick a person") && !(await saved("Message number")));

  // A read that comes back empty, as with a lapsed sign-in, proves nothing.
  await developer();
  world.users = [];
  await view("Manage");
  await view("People");
  await pause(600);
  check("an empty answer forgets nothing", await saved("Message number"));
},
"logo": async () => {
  // ---- The company logo in the top bar, in the spot the developer's message uses -----------------------
  const src = () => js("document.querySelector('header [data-logo] img')?.getAttribute('src') ?? ''");
  const onScreen = (selector) => js(`(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length ?? 0) > 0`);
  const logoShown = () => onScreen("header [data-logo] img");
  const card = () => js("getComputedStyle(document.querySelector('header [data-logo]')).backgroundColor === 'rgb(255, 255, 255)'");
  // Inside the bar, in the middle of the window.
  const inPlace = () => js("(() => { const el = document.querySelector('header [data-logo]') ?? document.querySelector('header [data-header-logo] button'); const b = el.getBoundingClientRect(), h = document.querySelector('header').getBoundingClientRect(); return b.width > 0 && b.top >= h.top && b.bottom <= h.bottom && Math.abs((b.left + b.right) / 2 - innerWidth / 2) < 40; })()");
  const pill = () => js("document.querySelector('header .notice-pill')?.textContent.trim() ?? ''");
  const press = (label) => js(`document.querySelector('header [aria-label="${label}"]').click()`).then(() => pause(500));
  const has = (label) => js(`!!document.querySelector('header [aria-label="${label}"]')`);
  const changed = (table, record) => js(`(() => {
    for (const s of window.__subs || []) {
      const ids = s.changes.map((c, i) => [c, i + 1]).filter(([c]) => c.table === ${JSON.stringify(table)}).map(([, i]) => i);
      if (ids.length) s.send([null, null, s.topic, "postgres_changes", { ids, data: { type: "UPDATE", schema: "public", table: ${JSON.stringify(table)}, record: ${JSON.stringify(record)}, old_record: {}, columns: [], commit_timestamp: new Date().toISOString() } }]);
    }
  })()`).then(() => pause(500));
  // An SVG with wide empty margins around a 100 by 50 mark, dropped on one of the two boxes.
  const drop = (slot) => js(`(() => { const dt = new DataTransfer(); dt.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect x="50" y="25" width="100" height="50" fill="#1d4ed8"/></svg>'], 'logo.svg', { type: 'image/svg+xml' })); document.querySelector('[data-slot=${slot}] [data-drop]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); })()`);
  const saved = () => calls.filter((c) => c.path === "/rest/v1/rpc/set_org_logo").map((c) => c.body);
  const uploads = () => calls.filter((c) => c.method === "POST" && c.path.startsWith("/storage/v1/object/org-logos/"));
  const LIGHT = `${ACME}/light-1.webp`, DARK = `${ACME}/dark-1.webp`;

  for (const appearance of ["light", "dark"]) {
    await open({ desktop: true, org: true, role: "owner", appearance }, 1040, 640);
    check(`with no logo the creator is offered to add one, in the top bar (${appearance})`, await hasIn("header [data-header-logo] button", "Add your company logo") && await inPlace());
    check(`and it is readable (${appearance})`, !(await faint()).length && !(await barriers()).length);
    await shot(`d1-logo-none-${appearance}`);
    await clickText("header [data-header-logo] button", "Add your company logo");
    check(`a dark logo waits for the light one (${appearance})`, await js("document.querySelector('[data-slot=dark] button').disabled"));
    await drop("light");
    await pause(600);
    const made = await js("(async () => { const img = document.querySelector('[data-slot=light] img'); if (!img) return null; await img.decode(); const blob = await (await fetch(img.src)).blob(); return `${blob.type} ${img.naturalWidth}x${img.naturalHeight}`; })()");
    check(`an SVG becomes a trimmed picture, never uploaded as it is (${made})`, made === "image/webp 432x216");
    check(`the window is readable (${appearance})`, !(await faint()).length && !(await barriers()).length);
    await shot(`d2-logo-window-${appearance}`);
    await clickText("[role=dialog] button", "Save");
    await pause(600);
    check(`saving uploads it to the organization's folder (${appearance})`, uploads().length === 1 && uploads()[0].path.includes(`/org-logos/${ACME}/light-`) && uploads()[0].path.endsWith(".webp"));
    check(`and records it (${appearance})`, saved().length === 1 && saved()[0].p_org === ACME && saved()[0].p_dark === false && saved()[0].p_path.startsWith(`${ACME}/light-`));
    check(`then it is in the top bar, without reloading (${appearance})`, (await src()).includes(`${ACME}/light-`) && await inPlace() && !(await js("!!document.querySelector('[role=dialog]')")));
  }

  for (const appearance of ["light", "dark"]) {
    await open({ desktop: true, org: true, role: "receiver", appearance, orgOwn: { logo_path: LIGHT } }, 1040, 640);
    check(`a receiver sees the logo in the top bar (${appearance})`, (await src()).includes("light-1") && await inPlace());
    check(`and cannot change it (${appearance})`, !(await has("Change logo")));
    check(`with no dark version it has a white card in dark mode only (${appearance})`, (await card()) === (appearance === "dark"));
    await shot(`d3-logo-receiver-${appearance}`);
    await open({ desktop: true, org: true, role: "sender", appearance, orgOwn: { logo_path: LIGHT, logo_dark_path: DARK } }, 1040, 640);
    check(`each mode has its own logo when there are two (${appearance})`, (await src()).includes(appearance === "dark" ? "dark-1" : "light-1") && !(await card()));
    check(`with nothing left under the chat list (${appearance})`, !(await js("!!document.querySelector('[data-banner]')")));
    await shot(`d4-logo-${appearance}`);
    await open({ desktop: true, org: true, role: "owner", appearance, orgOwn: { logo_path: LIGHT, logo_dark_path: DARK, theme_key: "christmas" } }, 1040, 640);
    check(`on a seasonal bar it sits on a white card (${appearance})`, (await src()).includes("light-1") && await card() && await inPlace());
    await shot(`d5-logo-seasonal-${appearance}`);
  }

  // ---- the developer's message takes the spot until it is closed
  for (const appearance of ["light", "dark"]) {
    await open({ desktop: true, org: true, role: "sender", appearance, header: "New features update. Click refresh.", orgOwn: { logo_path: LIGHT } }, 1040, 640);
    check(`a message takes the logo's spot (${appearance})`, (await pill()).includes("New features") && !(await logoShown()) && !(await has("Show message")));
    check(`and can be read and closed (${appearance})`, await has("Close message") && !(await faint()).length && !(await barriers()).length);
    await shot(`d6-message-${appearance}`);
    await press("Close message");
    check(`closing it shows the logo, and a way back (${appearance})`, !(await pill()) && await logoShown() && await inPlace() && await has("Show message"));
    check(`which is readable (${appearance})`, !(await faint()).length && !(await barriers()).length);
    await shot(`d7-message-closed-${appearance}`);
  }
  await press("Show message");
  check("the button brings the message back", (await pill()).includes("New features") && !(await logoShown()) && !(await has("Show message")));
  await press("Close message");
  await restart();
  check("closed stays closed after a restart", !(await pill()) && await logoShown() && await has("Show message"));
  await changed("header_message", { id: 1, message: "Server maintenance tonight", enabled: true });
  check("a new message shows by itself", (await pill()).includes("Server maintenance") && !(await logoShown()));
  await press("Close message");
  await changed("header_message", { id: 1, message: "Server maintenance tonight", enabled: false });
  check("turned off, there is nothing to bring back", !(await has("Show message")) && await logoShown());
  await changed("header_message", { id: 1, message: "Server maintenance tonight", enabled: true });
  check("and turned on again it shows", (await pill()).includes("Server maintenance"));

  await open({ desktop: true, org: true, role: "sender", orgOwn: { logo_path: LIGHT, status: "canceled" } }, 1040, 640);
  check("a plan problem takes the spot too, and cannot be closed", (await pill()).includes("canceled") && !(await has("Close message")) && !(await logoShown()));

  // ---- changes made elsewhere
  await open({ desktop: true, org: true, role: "admin" }, 1040, 640);
  check("with no logo, everyone but the creator sees nothing there", !(await js("!!document.querySelector('header [data-header-logo] > *')")));
  await changed("organizations", { id: uid(60), plan_key: "team", logo_path: LIGHT });
  check("a logo added elsewhere appears without a restart", (await src()).includes("light-1"));
  await changed("organizations", { id: uid(60), plan_key: "team", logo_path: null });
  check("and goes when it is removed", !(await logoShown()));

  await open({ desktop: true, org: true, role: "owner", noLogoSql: true }, 1040, 640);
  await clickText("header [data-header-logo] button", "Add your company logo");
  await drop("light");
  await pause(600);
  await clickText("[role=dialog] button", "Save");
  await pause(600);
  check("before the SQL has been run, saving says what to do", await hasIn("[role=dialog] [role=alert]", "org_logo.sql"));

  // ---- the developer, for any organization
  await open({ desktop: true, multi: true, role: "developer" }, 1040, 640);
  await clickText("button.app-tab", "Manage");
  await clickText("nav button", "Organizations");
  await clickText("[data-organizations] tbody button", "Acme Clinic");
  await clickText("[data-organizations] button", "Settings");
  await clickText("[data-organizations] button", "Add logo");
  await drop("light");
  await pause(600);
  await clickText("[role=dialog] button", "Save");
  await pause(900);
  check("a developer can set an organization's logo", saved().length === 1 && saved()[0].p_org === ACME);
  check("and sees it in its settings", await js("!!document.querySelector('[data-organizations] section[aria-label=Logo] img')"));
  await shot("d8-logo-developer");

  // the tabs are words, not capitals
  check("the tabs read People and Manage", await js("[...document.querySelectorAll('.app-tab')].map((t) => t.innerText.trim()).join() === 'People,Manage'"));
},
};

const only = process.argv.slice(5);
try {
  for (const name of only.length ? only : Object.keys(suites)) await suites[name]();
} catch (e) {
  failed++;
  console.log("FAIL harness:", (e.stack ?? e.message).split("\n").slice(0, 4).join(" | "));
}
const unexpected = errors.filter((e) => !/Failed to fetch|AuthRetryableFetchError/.test(e));
check("no uncaught errors or Vue warnings", !unexpected.length);
for (const e of unexpected.slice(0, 8)) console.log("  ", e.slice(0, 300));
ws.close();
const closed = new Promise((r) => edge.once("exit", r));
edge.kill();
await closed;
try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
process.exit(failed ? 1 : 0);

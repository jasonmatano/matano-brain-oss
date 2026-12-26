// The watcher's token is made on its own machine, allowed by an owner through a link, and never shown to anyone.
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { respond } from "../src/index.js";
import { watcherToken } from "../scripts/watcher-token.mjs";
import { readTokenFile, connection } from "../scripts/brain-watch.mjs";
import { world } from "./helpers/d1.mjs";

const ORIGIN = "https://brain-staging.northwindit.com";
const dir = () => mkdtempSync(join(tmpdir(), "watchtoken-"));
const root = fileURLToPath(new URL("..", import.meta.url));

function setup() {
  const { d, env } = world();
  delete env.DEV_AUTH; env.BRAIN_ORIGIN = ORIGIN;
  d.prepare("INSERT INTO members (tenant_id, email, role) VALUES ('northwind', 'sam+owner@northwindit.com', 'owner'), ('northwind', 'sam+member@northwindit.com', 'member')").run();
  const mail = [];
  const call = (path, { method = "GET", cookie, token, type = "application/json", body, from } = {}) => respond(new Request(`${ORIGIN}${path}`, {
    method, headers: { "content-type": type, ...(cookie ? { cookie } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(from ? { origin: from } : {}) }, body,
  }), env, { send: async (m) => mail.push(m) });
  async function session(email, next) {
    if (next) await call("/auth/start-form", { method: "POST", type: "application/x-www-form-urlencoded", body: new URLSearchParams({ tenant: "northwind", email, next }).toString() });
    else await call("/auth/start", { method: "POST", body: JSON.stringify({ tenant: "northwind", email }) });
    const l = new URL(/https:\/\/\S+/.exec(mail.at(-1).text)[0]);
    const r = await call(l.pathname + l.search);
    return { cookie: `brain_session=${/brain_session=([^;]+)/.exec(r.headers.get("set-cookie"))[1]}`, to: r.headers.get("location") };
  }
  const decide = (path, cookie, decision = "allow", from = ORIGIN) => call(path, { method: "POST", cookie, type: "application/x-www-form-urlencoded", body: `decision=${decision}`, from });
  return { d, env, call, session, decide };
}
const made = (o = {}) => {
  const file = join(dir(), "sub", "token");
  const r = watcherToken({ url: ORIGIN, workspace: "northwind", file, machine: "box-1", ...o });
  const u = new URL(r.link);
  return { ...r, path: u.pathname + u.search, token: readFileSync(file, "utf8").trim() };
};

test("the token is kept in a file only its user can read, and only its fingerprint leaves the machine", () => {
  const a = made();
  assert.equal(statSync(a.file).mode & 0o777, 0o600);
  assert.equal(statSync(join(a.file, "..")).mode & 0o777, 0o700);
  const secret = a.token.split(".")[2];
  assert.ok(secret.length >= 43);
  assert.ok(!JSON.stringify([a.link, a.code]).includes(secret));
  assert.deepEqual(readdirSync(join(a.file, "..")), ["token"], "a half written copy is left behind");
  // Again: the same token and link. --new: another one.
  const again = watcherToken({ url: ORIGIN, workspace: "northwind", file: a.file, machine: "box-1" });
  assert.equal(again.link, a.link); assert.equal(again.made, false);
  assert.throws(() => watcherToken({ url: ORIGIN, workspace: "other", file: a.file }), /another workspace/);
  assert.notEqual(watcherToken({ url: ORIGIN, workspace: "northwind", file: a.file, fresh: true, machine: "box-1" }).link, a.link);
  assert.throws(() => watcherToken({ url: "http://brain.example.com", workspace: "northwind", file: a.file }), /https/);
});

test("the script prints the link and never the token", () => {
  const file = join(dir(), "token");
  for (const extra of [[], [], ["--new"]]) {
    const r = spawnSync(process.execPath, [join(root, "scripts/watcher-token.mjs"), ORIGIN, "northwind", file, ...extra], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!(r.stdout + r.stderr).includes(readFileSync(file, "utf8").trim().split(".")[2]));
    assert.match(r.stdout, /\/watcher\/allow\?hash=[0-9a-f]{64}&machine=/);
  }
});

test("a token file others can read, or that holds something else, is refused without showing what is in it", () => {
  const a = made();
  chmodSync(a.file, 0o640);
  assert.throws(() => readTokenFile(a.file), /chmod 600/);
  chmodSync(a.file, 0o600);
  assert.equal(readTokenFile(a.file), a.token);
  writeFileSync(a.file, "hunter2-something-else\n");
  assert.throws(() => readTokenFile(a.file), (e) => /does not hold a watcher token/.test(e.message) && !/hunter2/.test(e.message));
  assert.throws(() => readTokenFile(dir()), /not a file/);
});

test("the watcher takes its board and token from watch.json; the environment still wins", () => {
  const read = (f) => `from ${f}`;
  assert.deepEqual(connection({ url: "https://a", token_file: "/x" }, {}, read), { url: "https://a", token: "from /x" });
  assert.deepEqual(connection({ url: "https://a", token_file: "/x" }, { BRAIN_URL: "https://b", BRAIN_TOKEN: "t" }, read), { url: "https://b", token: "t" });
  assert.throws(() => connection({ token_file: "/x" }, {}, read), /no board address/);
  assert.throws(() => connection({ url: "https://a" }, {}, read), /watcher-token\.mjs/);
  assert.throws(() => connection({ url: "https://a", token_file: "x" }, {}, read), /full path/);
});

test("an owner opens the link and allows it; the token then reaches the wake check and nothing else", async () => {
  const w = setup(), a = made();
  const wake = "/api/wake?instance=box-1:1";
  assert.equal((await w.call(wake, { token: a.token })).status, 401, "works before anyone allowed it");
  const { cookie } = await w.session("sam+owner@northwindit.com");
  const html = await (await w.call(a.path, { cookie })).text();
  assert.match(html, /Allow the watcher on box-1\?/); assert.ok(html.includes(a.code));
  assert.equal((await w.call(wake, { token: a.token })).status, 401, "opening the page allowed it");
  const done = await w.decide(a.path, cookie);
  assert.equal(done.status, 200); assert.match(await done.text(), /Watcher allowed/);
  assert.equal((await w.call(wake, { token: a.token })).status, 200);
  for (const path of ["/api/cards", "/api/me", "/api/agents", "/api/export.json", "/api/knowledge", "/api/tokens", "/api/members", "/api/watch"]) assert.equal((await w.call(path, { token: a.token })).status, 403, path);
  assert.equal((await w.call("/api/cards", { method: "POST", token: a.token, body: '{"title":"x"}' })).status, 403);
  assert.equal((await w.call("/api/wake", { method: "POST", token: a.token, body: "{}" })).status, 403);
  assert.equal((await w.call("/mcp", { method: "POST", token: a.token, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })).status, 401);
  const all = JSON.stringify(["api_tokens", "auth_events", "members"].map((t) => w.d.prepare(`SELECT * FROM ${t}`).all()));
  assert.ok(!all.includes(a.token.split(".")[2]), "the board holds the token itself");
  // Twice is once, and a revoked token stays revoked.
  assert.match(await (await w.decide(a.path, cookie)).text(), /already allowed/);
  const { tokens } = await (await w.call("/api/tokens", { cookie })).json();
  assert.deepEqual(tokens.map((t) => [t.label, t.scope, t.created_by]), [["Watcher on box-1", "wake", "sam+owner@northwindit.com"]]);
  await w.call(`/api/tokens/${tokens[0].id}/revoke`, { method: "POST", cookie, body: "{}" });
  assert.equal((await w.call(wake, { token: a.token })).status, 401);
  assert.equal((await w.decide(a.path, cookie)).status, 409);
  assert.equal((await w.call(wake, { token: a.token })).status, 401);
});

test("nobody else can allow it: a member, a stranger, another site, or a broken link", async () => {
  const w = setup(), a = made();
  const count = () => w.d.prepare("SELECT COUNT(*) AS n FROM api_tokens").get().n;
  const { cookie: member } = await w.session("sam+member@northwindit.com");
  assert.equal((await w.decide(a.path, member)).status, 403);
  assert.match(await (await w.decide(a.path, null)).text(), /Sign in/i);
  const { cookie } = await w.session("sam+owner@northwindit.com");
  assert.equal((await w.decide(a.path, cookie, "allow", "https://evil.example.com")).status, 403);
  assert.match(await (await w.decide(a.path, cookie, "deny")).text(), /Not allowed/);
  for (const p of ["/watcher/allow", "/watcher/allow?hash=abc&machine=x", a.path.replace("box-1", encodeURIComponent("<script>"))]) assert.equal((await w.call(p, { cookie })).status, 400, p);
  w.env.READ_ONLY = "1";
  assert.equal((await w.decide(a.path, cookie)).status, 403);
  assert.equal(count(), 0);
});

test("signing in from the link comes back to it", async () => {
  const w = setup(), a = made();
  assert.equal((await w.session("sam+owner@northwindit.com", a.path)).to, a.path);
});

test("tokens made before the migration keep working as they were", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const d = new DatabaseSync(":memory:");
  const files = readdirSync(join(root, "migrations")).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files.filter((f) => f < "0043")) d.exec(readFileSync(join(root, "migrations", f), "utf8"));
  d.exec("INSERT INTO tenants (id, name) VALUES ('acme', 'Acme')");
  d.exec("INSERT INTO api_tokens (tenant_id, id, token_hash, email, label, scope, created_by, last_used_at, revoked_at) VALUES ('acme', 'a', 'h1', 'x@northwindit.com', 'L', 'cards', 'me', '2026-01-01', NULL), ('acme', 'b', 'h2', 'x@northwindit.com', NULL, 'export', 'me', NULL, '2026-01-02')");
  const before = d.prepare("SELECT * FROM api_tokens ORDER BY id").all();
  d.exec(readFileSync(join(root, "migrations", files.find((f) => f.startsWith("0043"))), "utf8"));
  assert.deepEqual(d.prepare("SELECT * FROM api_tokens ORDER BY id").all(), before);
  assert.throws(() => d.exec("INSERT INTO api_tokens (tenant_id, id, token_hash, email, scope, created_by) VALUES ('acme', 'c', 'h1', 'x@northwindit.com', 'wake', 'me')"), /UNIQUE/);
});

test("run as its service runs it, the watcher polls with the token from the file and stops when told to", async () => {
  const a = made(), seen = [];
  const server = createServer((q, s) => { seen.push(q.headers.authorization); s.setHeader("content-type", "application/json"); s.end('{"agents":[],"unrouted":{"count":0,"latest":""},"dormant":[]}'); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const box = dir(), config = join(box, "watch.json"), bin = join(box, "bin");
  // No real tmux and no git pull: this machine's own sessions are never touched by a test.
  mkdirSync(bin); for (const n of ["tmux", "git"]) writeFileSync(join(bin, n), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  writeFileSync(config, JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, token_file: a.file, agents: { Builder: "Builder:0.0" }, auto_update: false }));
  const env = { PATH: `${bin}:${join(process.execPath, "..")}:/usr/bin:/bin`, HOME: box };
  const p = spawn("/bin/sh", [join(root, "scripts/brain-watch.sh"), config], { env });
  let out = ""; p.stdout.on("data", (b) => out += b); p.stderr.on("data", (b) => out += b);
  try {
    for (let i = 0; i < 100 && !seen.length; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(seen[0], `Bearer ${a.token}`, out);
    assert.ok(!out.includes(a.token.split(".")[2]), "the token is in the service's log");
    const over = new Promise((r) => p.on("close", r));
    p.kill("SIGTERM");
    // "close" waits for every holder of the pipe, so it comes only when the node process is gone too.
    assert.equal(await Promise.race([over, new Promise((r) => setTimeout(() => r("still running"), 8000))]), 0);
  } finally { p.kill("SIGKILL"); server.closeAllConnections(); server.close(); }
  const bad = spawnSync("/bin/sh", [join(root, "scripts/brain-watch.sh"), join(box, "none.json")], { env, encoding: "utf8", timeout: 20000 });
  assert.equal(bad.status, 2, "a setting it cannot run with has to stop it, not loop");
  assert.ok(existsSync(join(root, "scripts/brain-watch.service")));
});

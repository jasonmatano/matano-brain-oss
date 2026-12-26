// Per-assistant API tokens: made by an owner, shown once, stored as a hash,
// held to their scope, and dead the moment they are revoked or their member
// stops being an assistant.
import test from "node:test";
import assert from "node:assert/strict";
import { respond } from "../src/index.js";
import { hashToken } from "../src/auth.js";
import { world } from "./helpers/d1.mjs";

function setup() {
  const { d, env } = world();
  delete env.DEV_AUTH;
  env.BRAIN_ORIGIN = "https://brain-staging.northwindit.com";
  d.prepare("INSERT INTO members (tenant_id, email, role) VALUES ('northwind', 'sam+owner@northwindit.com', 'owner'), ('northwind', 'sam+member@northwindit.com', 'member'), ('northwind', 'sam+claude@northwindit.com', 'assistant'), ('acme', 'sam+acme@northwindit.com', 'assistant')").run();
  const mail = [];
  const call = (path, { method = "GET", body, cookie, token } = {}) => respond(new Request(`https://brain.test${path}`, {
    method, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body && method !== "GET" ? JSON.stringify(body) : undefined,
  }), env, { send: async (m) => mail.push(m) });
  async function session(email) {
    await call("/auth/start", { method: "POST", body: { tenant: "northwind", email } });
    const l = new URL(/https:\/\/\S+/.exec(mail.at(-1).text)[0]);
    const r = await call(l.pathname + l.search);
    return `brain_session=${/brain_session=([^;]+)/.exec(r.headers.get("set-cookie"))[1]}`;
  }
  return { d, env, call, session };
}

async function make(w, owner, body) {
  const r = await w.call("/api/tokens", { method: "POST", cookie: owner, body });
  return { status: r.status, data: await r.json() };
}

test("an owner makes a token, it is shown once, and it acts as its assistant", async () => {
  const w = setup();
  const owner = await w.session("sam+owner@northwindit.com");
  const { status, data } = await make(w, owner, { email: "sam+claude@northwindit.com", label: "Claude Code" });
  assert.equal(status, 201);
  const token = data.token.token;
  assert.match(token, /^brain\.northwind\.[A-Za-z0-9_-]{40,}$/);
  const list = await (await w.call("/api/tokens", { cookie: owner })).json();
  assert.equal(list.tokens.length, 1);
  assert.ok(!JSON.stringify(list).includes(token.split(".")[2]), "the list never carries the secret");
  assert.ok(!("token_hash" in list.tokens[0]));
  const dump = JSON.stringify(w.d.prepare("SELECT * FROM api_tokens").all());
  assert.ok(!dump.includes(token.split(".")[2]) && dump.includes(await hashToken(token.split(".")[2])));
  assert.deepEqual(await (await w.call("/api/me", { token })).json(), { tenant: "northwind", tenant_name: "Acme Group", timezone: "America/New_York", email: "sam+claude@northwindit.com", role: "assistant" });
  const made = await (await w.call("/api/cards", { method: "POST", token, body: { title: "From Claude" } })).json();
  assert.equal(made.card.updated_by, "sam+claude@northwindit.com");
});

test("only an owner makes tokens, only for an assistant, and a token reaches no admin route", async () => {
  const w = setup();
  const owner = await w.session("sam+owner@northwindit.com");
  const member = await w.session("sam+member@northwindit.com");
  assert.equal((await make(w, member, { email: "sam+claude@northwindit.com" })).status, 403);
  assert.equal((await make(w, owner, { email: "sam+member@northwindit.com" })).status, 400);
  assert.equal((await make(w, owner, { email: "sam+claude@northwindit.com", scope: "admin" })).status, 400);
  const token = (await make(w, owner, { email: "sam+claude@northwindit.com" })).data.token.token;
  for (const [path, method] of [["/api/members", "GET"], ["/api/tokens", "GET"], ["/api/tokens", "POST"], ["/auth/signout", "POST"]]) {
    assert.equal((await w.call(path, { method, token, body: { email: "sam+claude@northwindit.com" } })).status, 403, `${method} ${path}`);
  }
});

test("an export token reads the export and nothing else", async () => {
  const w = setup();
  const owner = await w.session("sam+owner@northwindit.com");
  const token = (await make(w, owner, { email: "sam+claude@northwindit.com", scope: "export" })).data.token.token;
  assert.equal((await w.call("/api/export.md", { token })).status, 200);
  assert.equal((await w.call("/api/export.json", { token })).status, 200);
  assert.equal((await w.call("/api/cards", { token })).status, 403);
  assert.equal((await w.call("/api/cards", { method: "POST", token, body: { title: "x" } })).status, 403);
  assert.equal((await w.call("/api/me", { token })).status, 403);
});

test("revoked, removed, demoted or on the wrong board, a token is refused", async () => {
  const w = setup();
  const owner = await w.session("sam+owner@northwindit.com");
  const a = (await make(w, owner, { email: "sam+claude@northwindit.com" })).data.token;
  assert.equal((await w.call("/api/me", { token: a.token })).status, 200);
  assert.equal((await w.call(`/api/tokens/${a.id}/revoke`, { method: "POST", cookie: owner, body: {} })).status, 200);
  assert.equal((await w.call("/api/me", { token: a.token })).status, 401, "revoked");

  const b = (await make(w, owner, { email: "sam+claude@northwindit.com" })).data.token.token;
  w.d.prepare("UPDATE members SET role = 'member' WHERE email = 'sam+claude@northwindit.com'").run();
  assert.equal((await w.call("/api/me", { token: b })).status, 401, "demoted");
  w.d.prepare("UPDATE members SET role = 'assistant', removed_at = datetime('now') WHERE email = 'sam+claude@northwindit.com'").run();
  assert.equal((await w.call("/api/me", { token: b })).status, 401, "removed");
  w.d.prepare("UPDATE members SET removed_at = NULL WHERE email = 'sam+claude@northwindit.com'").run();
  assert.equal((await w.call("/api/me", { token: b })).status, 200);
  assert.equal((await w.call("/api/me", { token: b.replace("brain.northwind.", "brain.acme.") })).status, 401, "wrong board");
  assert.equal((await w.call("/api/me", { token: "brain.northwind.nope" })).status, 401);
  assert.equal((await w.call("/api/me", { token: "garbage" })).status, 401);
});

test("last_used_at is written at most once an hour", async () => {
  const w = setup();
  const owner = await w.session("sam+owner@northwindit.com");
  const t = (await make(w, owner, { email: "sam+claude@northwindit.com" })).data.token;
  await w.call("/api/me", { token: t.token });
  const first = w.d.prepare("SELECT last_used_at FROM api_tokens").get().last_used_at;
  assert.ok(first);
  w.d.prepare("UPDATE api_tokens SET last_used_at = datetime('now', '-30 minutes')").run();
  const kept = w.d.prepare("SELECT last_used_at FROM api_tokens").get().last_used_at;
  await w.call("/api/me", { token: t.token });
  assert.equal(w.d.prepare("SELECT last_used_at FROM api_tokens").get().last_used_at, kept);
  w.d.prepare("UPDATE api_tokens SET last_used_at = datetime('now', '-2 hours')").run();
  await w.call("/api/me", { token: t.token });
  assert.equal(w.d.prepare("SELECT last_used_at > datetime('now', '-1 minute') AS fresh FROM api_tokens").get().fresh, 1);
});

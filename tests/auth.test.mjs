// Sign-in by emailed link, the session cookie, roles, and what the database
// keeps. Every request goes through respond() with DEV_AUTH off, so the cookie
// is the only way in.
import test from "node:test";
import assert from "node:assert/strict";
import { respond } from "../src/index.js";
import { hashToken } from "../src/auth.js";
import { world } from "./helpers/d1.mjs";

function setup() {
  const { d, env } = world();
  delete env.DEV_AUTH;
  env.BRAIN_ORIGIN = "https://brain-staging.northwindit.com";
  d.prepare("INSERT INTO members (tenant_id, email, name, role) VALUES ('northwind', 'sam+owner@northwindit.com', 'Sam', 'owner'), ('northwind', 'sam+member@northwindit.com', 'M', 'member'), ('northwind', 'sam+bot@northwindit.com', 'Bot', 'assistant'), ('acme', 'sam+acme@northwindit.com', 'A', 'owner')").run();
  const mail = [];
  const send = async (m) => { mail.push(m); };
  const call = (path, { method = "GET", body, cookie, host = "brain-staging.northwindit.com", type = "application/json" } = {}) => respond(new Request(`https://${host}${path}`, {
    method, headers: { ...(type ? { "content-type": type } : {}), ...(cookie ? { cookie } : {}) },
    body: body && method !== "GET" ? JSON.stringify(body) : undefined,
  }), env, { send });
  const start = (email, tenant = "northwind", host) => call("/auth/start", { method: "POST", body: { tenant, email }, host });
  const linkOf = (m) => new URL(/https:\/\/\S+/.exec(m.text)[0]);
  async function signIn(email, tenant = "northwind") {
    await start(email, tenant);
    const link = linkOf(mail.at(-1));
    const r = await call(link.pathname + link.search);
    assert.equal(r.status, 303);
    return /brain_session=([^;]+)/.exec(r.headers.get("set-cookie"))[1];
  }
  return { d, env, mail, call, start, linkOf, signIn };
}

test("an emailed link signs a member in once, and the session names them", async () => {
  const w = setup();
  assert.equal((await w.start("Sam+Owner@northwindit.com")).status, 202);
  assert.equal(w.mail.length, 1);
  assert.equal(w.mail[0].to, "sam+owner@northwindit.com");
  const link = w.linkOf(w.mail[0]);
  assert.equal(link.origin, "https://brain-staging.northwindit.com");
  const r = await w.call(link.pathname + link.search);
  assert.equal(r.status, 303);
  const set = r.headers.get("set-cookie");
  for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) assert.match(set, new RegExp(flag));
  const cookie = `brain_session=${/brain_session=([^;]+)/.exec(set)[1]}`;
  assert.deepEqual(await (await w.call("/api/me", { cookie })).json(), { tenant: "northwind", tenant_name: "Acme Group", timezone: "America/New_York", email: "sam+owner@northwindit.com", role: "owner" });
  const made = await (await w.call("/api/cards", { method: "POST", cookie, body: { title: "x" } })).json();
  assert.equal(made.card.updated_by, "sam+owner@northwindit.com");
  assert.equal((await w.call(link.pathname + link.search)).status, 400, "a link works once");
});

test("a stranger, an assistant and an unknown board get the same answer and no mail", async () => {
  const w = setup();
  for (const [email, tenant] of [["sam+nobody@northwindit.com", "northwind"], ["sam+bot@northwindit.com", "northwind"], ["sam+owner@northwindit.com", "nosuch"], ["sam+acme@northwindit.com", "northwind"]]) {
    const r = await w.start(email, tenant);
    assert.equal(r.status, 202, email);
    assert.deepEqual(await r.json(), { sent: true });
  }
  assert.equal(w.mail.length, 0);
  const refused = w.d.prepare("SELECT why FROM auth_events WHERE state = 'refused' ORDER BY id").all().map((r) => r.why);
  assert.deepEqual(refused, ["not a member", "assistants sign in by token", "not a member"]);
});

test("the database keeps hashes, never a link or a session", async () => {
  const w = setup();
  const value = await w.signIn("sam+owner@northwindit.com");
  const token = new URL(/https:\/\/\S+/.exec(w.mail[0].text)[0]).searchParams.get("t");
  const session = value.slice(value.indexOf(".") + 1);
  const dump = JSON.stringify([...w.d.prepare("SELECT * FROM signin_links").all(), ...w.d.prepare("SELECT * FROM sessions").all(), ...w.d.prepare("SELECT * FROM auth_events").all()]);
  assert.ok(!dump.includes(token) && !dump.includes(session));
  assert.ok(dump.includes(await hashToken(token)) && dump.includes(await hashToken(session)));
});

test("the link's address is BRAIN_ORIGIN even when the Host header is somebody else's", async () => {
  const w = setup();
  await w.start("sam+owner@northwindit.com", "northwind", "evil.example");
  assert.equal(w.linkOf(w.mail[0]).origin, "https://brain-staging.northwindit.com");
  delete w.env.BRAIN_ORIGIN;
  assert.equal((await w.start("sam+owner@northwindit.com")).status, 503);
});

test("an expired link, an expired, signed-out or removed session, all refused", async () => {
  const w = setup();
  await w.start("sam+owner@northwindit.com");
  w.d.prepare("UPDATE signin_links SET expires_at = datetime('now', '-1 minute')").run();
  const l = w.linkOf(w.mail[0]);
  assert.equal((await w.call(l.pathname + l.search)).status, 400);

  let cookie = `brain_session=${await w.signIn("sam+owner@northwindit.com")}`;
  assert.equal((await w.call("/api/me", { cookie })).status, 200);
  w.d.prepare("UPDATE sessions SET expires_at = datetime('now', '-1 minute')").run();
  assert.equal((await w.call("/api/me", { cookie })).status, 401, "expired");

  cookie = `brain_session=${await w.signIn("sam+owner@northwindit.com")}`;
  assert.equal((await w.call("/auth/signout", { method: "POST", cookie, body: {} })).status, 204);
  assert.equal((await w.call("/api/me", { cookie })).status, 401, "signed out");

  cookie = `brain_session=${await w.signIn("sam+member@northwindit.com")}`;
  w.d.prepare("UPDATE members SET removed_at = datetime('now') WHERE email = 'sam+member@northwindit.com'").run();
  assert.equal((await w.call("/api/me", { cookie })).status, 401, "removed");
});

test("a session is good on its own board only", async () => {
  const w = setup();
  const value = await w.signIn("sam+owner@northwindit.com");
  const forged = `brain_session=acme${value.slice(value.indexOf("."))}`;
  assert.equal((await w.call("/api/me", { cookie: forged })).status, 401);
  assert.equal((await w.call("/api/me", { cookie: "brain_session=northwind.not-a-session" })).status, 401);
  assert.equal((await w.call("/api/me")).status, 401);
});

test("five links an hour per address, then silence", async () => {
  const w = setup();
  for (let i = 0; i < 7; i++) assert.equal((await w.start("sam+owner@northwindit.com")).status, 202);
  assert.equal(w.mail.length, 5);
});

test("only an owner manages members, and a write must be JSON", async () => {
  const w = setup();
  const member = `brain_session=${await w.signIn("sam+member@northwindit.com")}`;
  assert.equal((await w.call("/api/members", { cookie: member })).status, 403);
  assert.equal((await w.call("/api/members", { method: "POST", cookie: member, body: { email: "sam+x@northwindit.com", role: "owner" } })).status, 403);
  const owner = `brain_session=${await w.signIn("sam+owner@northwindit.com")}`;
  const r = await w.call("/api/members", { method: "POST", cookie: owner, body: { email: "Sam+New@northwindit.com", role: "member" } });
  assert.equal(r.status, 201);
  assert.equal((await r.json()).member.email, "sam+new@northwindit.com");
  assert.equal((await w.call("/api/members", { method: "POST", cookie: owner, body: { email: "sam+y@northwindit.com", role: "god" } })).status, 400);
  assert.equal((await w.call("/api/cards", { method: "POST", cookie: owner, body: { title: "x" }, type: "text/plain" })).status, 415);
});

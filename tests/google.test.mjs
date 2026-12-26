// Sign in with Google. Google is played by a key pair made here: the tests sign
// ID tokens with it and answer the token and key requests through `fetcher`.
import test from "node:test";
import assert from "node:assert/strict";
import { respond } from "../src/index.js";
import { forgetGoogleKeys, googleFinish } from "../src/google.js";
import { world } from "./helpers/d1.mjs";

const CLIENT = "test-client.apps.googleusercontent.com";
const ORIGIN = "https://brain-staging.northwindit.com";
const enc = new TextEncoder();
const b64u = (b) => Buffer.from(b).toString("base64url");

async function googleDouble() {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const other = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const sign = async (claims, { key = pair.privateKey, kid = "k1", alg = "RS256" } = {}) => {
    const head = b64u(JSON.stringify({ alg, kid, typ: "JWT" }));
    const body = b64u(JSON.stringify(claims));
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(`${head}.${body}`));
    return `${head}.${body}.${b64u(sig)}`;
  };
  const calls = [];
  let next = null; // the claims (or a token string) the next code exchange answers with
  const fetcher = async (url, init = {}) => {
    calls.push({ url: String(url), body: init.body ? String(init.body) : "" });
    if (String(url) === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [jwk] });
    if (String(url) === "https://oauth2.googleapis.com/token") {
      const token = typeof next === "function" ? await next() : next;
      return Response.json({ id_token: token, access_token: "unused" });
    }
    return new Response("no", { status: 404 });
  };
  return { sign, other, fetcher, calls, answer: (f) => { next = f; } };
}

function setup() {
  forgetGoogleKeys();
  const { d, env } = world();
  delete env.DEV_AUTH;
  Object.assign(env, { BRAIN_ORIGIN: ORIGIN, GOOGLE_CLIENT_ID: CLIENT, GOOGLE_CLIENT_SECRET: "test-secret" });
  d.prepare("INSERT INTO members (tenant_id, email, role) VALUES ('northwind', 'sam+owner@northwindit.com', 'owner'), ('northwind', 'sam+bot@northwindit.com', 'assistant'), ('acme', 'sam+acme@northwindit.com', 'owner')").run();
  return { d, env };
}

const cookieFrom = (r, name) => {
  const all = r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get("set-cookie")];
  for (const c of all) { const m = new RegExp(`^${name}=([^;]*)`).exec(c || ""); if (m) return m[1]; }
  return null;
};

async function begin(env, g, tenant = "northwind", next = null) {
  const q = new URLSearchParams({ tenant, ...(next ? { next } : {}) });
  const r = await respond(new Request(`${ORIGIN}/auth/google?${q}`), env, { fetcher: g.fetcher });
  assert.equal(r.status, 302);
  const to = new URL(r.headers.get("location"));
  return { to, state: to.searchParams.get("state"), nonce: to.searchParams.get("nonce"), cookie: cookieFrom(r, "brain_google") };
}
const finish = (env, g, { state, cookie }, extra = "") => respond(new Request(`${ORIGIN}/auth/google/callback?code=c0de&state=${encodeURIComponent(state)}${extra}`, {
  headers: cookie ? { cookie: `brain_google=${cookie}` } : {},
}), env, { fetcher: g.fetcher });
const claims = (over = {}) => ({ iss: "https://accounts.google.com", aud: CLIENT, exp: Math.floor(Date.now() / 1000) + 300, email: "Sam+Owner@northwindit.com", email_verified: true, ...over });

test("a member signs in with Google: PKCE and a nonce go out, a verified ID token comes back, and the session works", async () => {
  const { env } = setup();
  const g = await googleDouble();
  const s = await begin(env, g);
  assert.equal(s.to.origin + s.to.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(s.to.searchParams.get("client_id"), CLIENT);
  assert.equal(s.to.searchParams.get("redirect_uri"), `${ORIGIN}/auth/google/callback`);
  assert.equal(s.to.searchParams.get("code_challenge_method"), "S256");
  assert.equal(s.to.searchParams.get("scope"), "openid email");
  assert.ok(s.state && s.nonce && s.cookie);
  assert.doesNotMatch(decodeURIComponent(s.cookie), /test-secret/);
  g.answer(() => g.sign(claims({ nonce: s.nonce })));
  const r = await finish(env, g, s);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get("location"), "/");
  const exchange = g.calls.find((c) => c.url.includes("oauth2.googleapis.com/token"));
  assert.match(exchange.body, /code_verifier=[A-Za-z0-9_-]{80,}/, "the verifier was not sent");
  const session = cookieFrom(r, "brain_session");
  assert.ok(session);
  assert.equal(cookieFrom(r, "brain_google"), "", "the state cookie was not cleared");
  const me = await respond(new Request(`${ORIGIN}/api/me`, { headers: { cookie: `brain_session=${session}` } }), env);
  assert.deepEqual(await me.json(), { tenant: "northwind", tenant_name: "Acme Group", timezone: "America/New_York", email: "sam+owner@northwindit.com", role: "owner" });
});

test("NO SESSION unless every check holds: each way the answer can be wrong is refused", async () => {
  const { env } = setup();
  const g = await googleDouble();
  const cases = {
    "signed by another key": async (n) => g.sign(claims({ nonce: n }), { key: g.other.privateKey }),
    "another app's token": async (n) => g.sign(claims({ nonce: n, aud: "someone-else.apps.googleusercontent.com" })),
    "not from Google": async (n) => g.sign(claims({ nonce: n, iss: "https://evil.example" })),
    "expired": async (n) => g.sign(claims({ nonce: n, exp: Math.floor(Date.now() / 1000) - 600 })),
    "another sign-in's nonce": async () => g.sign(claims({ nonce: "not-this-one" })),
    "an unverified address": async (n) => g.sign(claims({ nonce: n, email_verified: false })),
    "an unsigned token": async (n) => `${b64u(JSON.stringify({ alg: "none", kid: "k1" }))}.${b64u(JSON.stringify(claims({ nonce: n })))}.`,
    "a key Google does not list": async (n) => g.sign(claims({ nonce: n }), { kid: "k9" }),
    "not a member": async (n) => g.sign(claims({ nonce: n, email: "stranger@example.com" })),
    "an assistant": async (n) => g.sign(claims({ nonce: n, email: "sam+bot@northwindit.com" })),
    "a member of another workspace": async (n) => g.sign(claims({ nonce: n, email: "sam+acme@northwindit.com" })),
  };
  for (const [label, make] of Object.entries(cases)) {
    const s = await begin(env, g);
    g.answer(() => make(s.nonce));
    const r = await finish(env, g, s);
    assert.ok(r.status >= 400, `${label} answered ${r.status}`);
    assert.equal(cookieFrom(r, "brain_session"), null, `${label} got a session`);
    assert.match(await r.text(), /<h1>Sign in<\/h1>/, `${label} did not land back on the sign-in page`);
  }
});

test("the state cookie: missing, forged, from another sign-in or out of date, nothing reaches Google's token endpoint", async () => {
  const { env } = setup();
  const g = await googleDouble();
  const a = await begin(env, g);
  const b = await begin(env, g);
  const [body, sig] = a.cookie.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), t: "acme" })).toString("base64url");
  const runs = {
    "no cookie": { state: a.state, cookie: null },
    "another sign-in's state": { state: b.state, cookie: a.cookie },
    "a forged workspace": { state: a.state, cookie: `${forged}.${sig}` },
    "garbage": { state: a.state, cookie: "x.y" },
  };
  for (const [label, s] of Object.entries(runs)) {
    const r = await finish(env, g, s);
    assert.equal(r.status, 400, label);
    assert.equal(cookieFrom(r, "brain_session"), null, label);
  }
  const cancelled = await finish(env, g, a, "&error=access_denied");
  assert.equal(cancelled.status, 403);
  assert.equal(g.calls.filter((c) => c.url.includes("oauth2.googleapis.com/token")).length, 0);
  // Out of date: a cookie sealed with a different secret is as good as expired.
  const stale = await finish({ ...env, GOOGLE_CLIENT_SECRET: "rotated" }, g, a);
  assert.equal(stale.status, 400);
});

test("after Google, a connector's approval comes back to its authorize page, and nowhere else", async () => {
  const { env } = setup();
  const g = await googleDouble();
  const next = "/oauth/authorize?client_id=abc&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb";
  const s = await begin(env, g, "northwind", next);
  g.answer(() => g.sign(claims({ nonce: s.nonce })));
  assert.equal((await finish(env, g, s)).headers.get("location"), next);
  const evil = await begin(env, g, "northwind", "https://evil.example/");
  g.answer(() => g.sign(claims({ nonce: evil.nonce })));
  assert.equal((await finish(env, g, evil)).headers.get("location"), "/");
});

test("without Google configured there is no Google button, and /auth/google says so instead of half working", async () => {
  const { env } = setup();
  delete env.GOOGLE_CLIENT_SECRET;
  const page = await (await respond(new Request(`${ORIGIN}/`), env)).text();
  assert.doesNotMatch(page, /Continue with Google/);
  assert.match(page, /Email me a link/);
  const r = await respond(new Request(`${ORIGIN}/auth/google?tenant=northwind`), env);
  assert.equal(r.status, 503);
  env.GOOGLE_CLIENT_SECRET = "test-secret";
  const on = await respond(new Request(`${ORIGIN}/`), env);
  assert.match(await on.text(), /Continue with Google/);
  assert.match(on.headers.get("content-security-policy"), /form-action 'self' https:\/\/accounts\.google\.com/);
});

test("a workspace name that is not a slug never reaches Google", async () => {
  const { env } = setup();
  for (const t of ["", "Acme Group", "../x", "a".repeat(80)]) {
    const r = await respond(new Request(`${ORIGIN}/auth/google?tenant=${encodeURIComponent(t)}`), env);
    assert.equal(r.status, 400, JSON.stringify(t));
    assert.equal(r.headers.get("location"), null);
  }
});

test("a sign-in left for more than 10 minutes is refused before Google is asked anything", async () => {
  const { env } = setup();
  const g = await googleDouble();
  const s = await begin(env, g);
  g.answer(() => g.sign(claims({ nonce: s.nonce, exp: Math.floor(Date.now() / 1000) + 3600 })));
  const req = new Request(`${ORIGIN}/auth/google/callback?code=c0de&state=${s.state}`, { headers: { cookie: `brain_google=${s.cookie}` } });
  await assert.rejects(googleFinish(env, req, new URL(req.url), g.fetcher, Date.now() + 11 * 60_000), (e) => e.status === 400);
  assert.equal(g.calls.filter((c) => c.url.includes("oauth2.googleapis.com/token")).length, 0);
  const ok = await googleFinish(env, req, new URL(req.url), g.fetcher, Date.now() + 9 * 60_000);
  assert.equal(ok.next, "/");
});

test("on a new install, Google signs the first owner in and makes the workspace; a stranger makes nothing", async () => {
  const { d, env } = setup();
  Object.assign(env, { FIRST_WORKSPACE: "newco", FIRST_WORKSPACE_NAME: "New Co", FIRST_OWNER: "first@example.com" });
  const g = await googleDouble();
  const attempt = async (over) => { const s = await begin(env, g, "newco"); g.answer(() => g.sign(claims({ nonce: s.nonce, ...over }))); return finish(env, g, s); };
  const made = () => d.prepare("SELECT name FROM tenants WHERE id = 'newco'").get();
  assert.equal((await attempt({ email: "stranger@example.com" })).status, 403);
  assert.equal((await attempt({ email: "first@example.com", email_verified: false })).status, 401);
  assert.equal(made(), undefined);
  const r = await attempt({ email: "First@Example.com" });
  assert.equal(r.status, 303);
  assert.equal(made().name, "New Co");
  const me = await (await respond(new Request(`${ORIGIN}/api/me`, { headers: { cookie: `brain_session=${cookieFrom(r, "brain_session")}` } }), env)).json();
  assert.deepEqual([me.tenant, me.email, me.role], ["newco", "first@example.com", "owner"]);
});

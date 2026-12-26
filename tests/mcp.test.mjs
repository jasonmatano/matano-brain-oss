// The MCP connector: discovery, registration, consent, PKCE, tokens and the
// tools. Driven the way a client drives it, through respond(), DEV_AUTH off.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { respond } from "../src/index.js";
import { hashToken } from "../src/auth.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const ORIGIN = "https://brain-staging.northwindit.com";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const b64u = (b) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function setup() {
  const { d, env } = world();
  seedAgents(d, ["Claude"]);
  delete env.DEV_AUTH;
  env.BRAIN_ORIGIN = ORIGIN;
  d.prepare("INSERT INTO members (tenant_id, email, role) VALUES ('northwind', 'sam+owner@northwindit.com', 'owner'), ('northwind', 'sam+claude@northwindit.com', 'assistant')").run();
  const mail = [];
  const call = (path, { method = "GET", json, form, cookie, token, headers = {} } = {}) => respond(new Request(`${ORIGIN}${path}`, {
    method, redirect: "manual",
    headers: { ...(json !== undefined ? { "content-type": "application/json" } : {}), ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}), ...(cookie ? { cookie } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: json !== undefined ? JSON.stringify(json) : form ? new URLSearchParams(form).toString() : undefined,
  }), env, { send: async (m) => mail.push(m) });
  async function session(email = "sam+owner@northwindit.com") {
    await call("/auth/start", { method: "POST", json: { tenant: "northwind", email } });
    const l = new URL(/https:\/\/\S+/.exec(mail.at(-1).text)[0]);
    const r = await call(l.pathname + l.search);
    return `brain_session=${/brain_session=([^;]+)/.exec(r.headers.get("set-cookie"))[1]}`;
  }
  async function connect({ name = "Claude", cookie } = {}) {
    const reg = await (await call("/oauth/register", { method: "POST", json: { client_name: name, redirect_uris: [REDIRECT] } })).json();
    const verifier = b64u(randomBytes(32));
    const challenge = b64u(createHash("sha256").update(verifier).digest());
    const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "st8" }).toString();
    const c = cookie || await session();
    const allow = await call(`/oauth/authorize?${q}`, { method: "POST", cookie: c, form: { decision: "allow" }, headers: { origin: ORIGIN } });
    assert.equal(allow.status, 302);
    const back = new URL(allow.headers.get("location"));
    return { reg, verifier, q, cookie: c, back, code: back.searchParams.get("code") };
  }
  const exchange = (form) => call("/oauth/token", { method: "POST", form });
  const rpc = (token, method, params, id = 1) => call("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id, method, params } });
  return { d, env, call, session, connect, exchange, rpc, mail };
}

test("without a token /mcp says where to sign in, and discovery names every endpoint", async () => {
  const w = setup();
  const r = await w.rpc(undefined, "initialize", {});
  assert.equal(r.status, 401);
  assert.equal(r.headers.get("www-authenticate"), `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource"`);
  const pr = await (await w.call("/.well-known/oauth-protected-resource")).json();
  assert.deepEqual(pr.authorization_servers, [ORIGIN]);
  const md = await (await w.call("/.well-known/oauth-authorization-server")).json();
  assert.deepEqual(md.code_challenge_methods_supported, ["S256"]);
  assert.equal(md.token_endpoint, `${ORIGIN}/oauth/token`);
});

test("register, approve, exchange, then the tools act as the person via the client", async () => {
  const w = setup();
  const { reg, verifier, back, code } = await w.connect({ name: "Claude" });
  assert.equal(back.origin + back.pathname, REDIRECT);
  assert.equal(back.searchParams.get("state"), "st8");
  assert.equal(back.searchParams.get("iss"), ORIGIN);
  const tok = await (await w.exchange({ grant_type: "authorization_code", code, client_id: reg.client_id, redirect_uri: REDIRECT, code_verifier: verifier })).json();
  assert.equal(tok.token_type, "Bearer");
  assert.equal(tok.expires_in, 3600);
  const init = await (await w.rpc(tok.access_token, "initialize", { protocolVersion: "2025-06-18" })).json();
  assert.equal(init.result.serverInfo.name, "brain");
  assert.equal((await w.call("/mcp", { method: "POST", token: tok.access_token, json: { jsonrpc: "2.0", method: "notifications/initialized" } })).status, 202);
  const tools = (await (await w.rpc(tok.access_token, "tools/list")).json()).result.tools.map((t) => t.name);
  assert.deepEqual(tools, ["list_cards", "get_card", "create_card", "update_card", "add_log", "inbox", "export_board", "check_in", "register_agent", "write_note", "search_notes", "list_ideas", "list_clients", "list_roles", "add_roles", "set_agent_roles", "list_agents", "list_projects", "get_project", "create_project", "propose_plan", "ask_person", "withdraw_ask", "renew_ask", "report_refused", "list_asks", "recall", "remember", "sort_capture", "attach_file", "get_file", "guide"]);
  const made = await (await w.rpc(tok.access_token, "tools/call", { name: "create_card", arguments: { title: "From MCP", lane: "progress", owner: "Claude", action: "Start" } })).json();
  const card = JSON.parse(made.result.content[0].text);
  assert.equal(card.updated_by, "sam+owner@northwindit.com via Claude");
  await w.rpc(tok.access_token, "tools/call", { name: "update_card", arguments: { id: card.id, if_version: 1, patch: { lane: "done" } } });
  const stale = await (await w.rpc(tok.access_token, "tools/call", { name: "update_card", arguments: { id: card.id, if_version: 1, patch: { lane: "queued" } } })).json();
  assert.equal(stale.result.isError, true);
  assert.match(stale.result.content[0].text, /changed since you read it[\s\S]*"version": 2/);
  // The refresh token is replaced on use: the old one works once.
  const again = await (await w.exchange({ grant_type: "refresh_token", refresh_token: tok.refresh_token, client_id: reg.client_id })).json();
  assert.ok(again.access_token && again.access_token !== tok.access_token);
  assert.equal((await w.exchange({ grant_type: "refresh_token", refresh_token: tok.refresh_token, client_id: reg.client_id })).status, 400);
  // Hashes only.
  const dump = JSON.stringify([...w.d.prepare("SELECT * FROM oauth_codes").all(), ...w.d.prepare("SELECT * FROM oauth_tokens").all()]);
  for (const t of [code, tok.access_token, tok.refresh_token]) {
    const secret = t.slice(t.indexOf(".") + 1);
    assert.ok(!dump.includes(secret) && dump.includes(await hashToken(secret)));
  }
});

test("a wrong verifier, a replayed code, another client or another redirect gets no token", async () => {
  const w = setup();
  const a = await w.connect();
  const base = { grant_type: "authorization_code", client_id: a.reg.client_id, redirect_uri: REDIRECT };
  const wrong = await w.exchange({ ...base, code: a.code, code_verifier: b64u(randomBytes(32)) });
  assert.equal(wrong.status, 400);
  assert.equal((await wrong.json()).error, "invalid_grant");
  assert.equal((await w.exchange({ ...base, code: a.code, code_verifier: a.verifier })).status, 400, "the failed try spent the code");

  const b = await w.connect({ cookie: a.cookie });
  const other = (await (await w.call("/oauth/register", { method: "POST", json: { client_name: "Other", redirect_uris: [REDIRECT] } })).json()).client_id;
  assert.equal((await w.exchange({ ...base, client_id: other, code: b.code, code_verifier: b.verifier })).status, 400);
  const c = await w.connect({ cookie: a.cookie });
  assert.equal((await w.exchange({ ...base, redirect_uri: "https://claude.ai/elsewhere", code: c.code, code_verifier: c.verifier })).status, 400);
  const d = await w.connect({ cookie: a.cookie });
  assert.equal((await w.exchange({ ...base, code: d.code, code_verifier: d.verifier })).status, 200);
  assert.equal((await w.exchange({ ...base, code: d.code, code_verifier: d.verifier })).status, 400, "replayed");
});

test("authorize refuses an unregistered redirect without redirecting, and consent escapes the client's name", async () => {
  const w = setup();
  const cookie = await w.session();
  assert.equal((await w.call("/oauth/register", { method: "POST", json: { redirect_uris: ["http://evil.example/cb"] } })).status, 400);
  const reg = await (await w.call("/oauth/register", { method: "POST", json: { client_name: "<img src=x onerror=alert(1)>", redirect_uris: [REDIRECT] } })).json();
  const ch = b64u(createHash("sha256").update("x".repeat(43)).digest());
  const q = (o) => new URLSearchParams({ response_type: "code", client_id: reg.client_id, code_challenge: ch, code_challenge_method: "S256", ...o }).toString();
  const bad = await w.call(`/oauth/authorize?${q({ redirect_uri: "https://evil.example/cb" })}`, { cookie });
  assert.equal(bad.status, 400);
  assert.equal(bad.headers.get("location"), null);
  assert.equal((await w.call(`/oauth/authorize?${q({ redirect_uri: REDIRECT, code_challenge_method: "plain" })}`, { cookie })).status, 400);
  const consent = await w.call(`/oauth/authorize?${q({ redirect_uri: REDIRECT })}`, { cookie });
  const html = await consent.text();
  assert.ok(!html.includes("<img") && html.includes("&lt;img"));
  assert.doesNotMatch(html, /<script/i);
  assert.match(consent.headers.get("content-security-policy"), /form-action 'self' https:\/\/claude\.ai/);
  assert.match(html, /as <strong>sam\+owner@northwindit\.com<\/strong>/);
  const unsigned = await w.call(`/oauth/authorize?${q({ redirect_uri: REDIRECT })}`);
  assert.match(await unsigned.text(), /Sign in to finish connecting/);
});

test("consent from another site is refused, and Deny sends access_denied back", async () => {
  const w = setup();
  const cookie = await w.session();
  const reg = await (await w.call("/oauth/register", { method: "POST", json: { client_name: "C", redirect_uris: [REDIRECT] } })).json();
  const ch = b64u(createHash("sha256").update("y".repeat(43)).digest());
  const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: ch, code_challenge_method: "S256", state: "s" }).toString();
  assert.equal((await w.call(`/oauth/authorize?${q}`, { method: "POST", cookie, form: { decision: "allow" }, headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await w.call(`/oauth/authorize?${q}`, { method: "POST", cookie, form: { decision: "allow" }, headers: { origin: "null" } })).status, 403);
  // A browser sends a real Origin on the consent POST only if the page's referrer policy allows it.
  assert.equal((await w.call(`/oauth/authorize?${q}`, { cookie })).headers.get("referrer-policy"), "same-origin");
  assert.equal(w.d.prepare("SELECT COUNT(*) AS n FROM oauth_codes").get().n, 0);
  const deny = await w.call(`/oauth/authorize?${q}`, { method: "POST", cookie, form: { decision: "deny" }, headers: { origin: ORIGIN } });
  const to = new URL(deny.headers.get("location"));
  assert.equal(to.searchParams.get("error"), "access_denied");
  assert.equal(to.searchParams.get("code"), null);
});

test("an expired token, a removed member, an export token: no tools", async () => {
  const w = setup();
  const a = await w.connect();
  const tok = await (await w.exchange({ grant_type: "authorization_code", code: a.code, client_id: a.reg.client_id, redirect_uri: REDIRECT, code_verifier: a.verifier })).json();
  assert.equal((await w.rpc(tok.access_token, "ping")).status, 200);
  w.d.prepare("UPDATE oauth_tokens SET expires_at = datetime('now', '-1 second') WHERE kind = 'access'").run();
  assert.equal((await w.rpc(tok.access_token, "ping")).status, 401, "expired");
  const fresh = await (await w.exchange({ grant_type: "refresh_token", refresh_token: tok.refresh_token, client_id: a.reg.client_id })).json();
  assert.equal((await w.rpc(fresh.access_token, "ping")).status, 200);
  w.d.prepare("UPDATE members SET removed_at = datetime('now') WHERE email = 'sam+owner@northwindit.com'").run();
  assert.equal((await w.rpc(fresh.access_token, "ping")).status, 401, "removed");
  assert.equal((await w.call("/api/cards", { token: fresh.access_token })).status, 401, "an OAuth token is for /mcp only");
  w.d.prepare("UPDATE members SET removed_at = NULL").run();

  const owner = await w.session();
  const mk = async (scope) => (await (await w.call("/api/tokens", { method: "POST", cookie: owner, json: { email: "sam+claude@northwindit.com", scope } })).json()).token.token;
  assert.equal((await w.rpc(await mk("cards"), "tools/list")).status, 200, "an assistant token with scope cards works");
  assert.equal((await w.rpc(await mk("export"), "tools/list")).status, 401);
});

test("sign-in from the authorize page comes back to it, and only to it", async () => {
  const w = setup();
  const next = "/oauth/authorize?response_type=code&client_id=abc";
  await w.call("/auth/start-form", { method: "POST", form: { tenant: "northwind", email: "sam+owner@northwindit.com", next } });
  let l = new URL(/https:\/\/\S+/.exec(w.mail.at(-1).text)[0]);
  assert.equal(l.searchParams.get("next"), next);
  assert.equal((await w.call(l.pathname + l.search)).headers.get("location"), next);
  for (const evil of ["//evil.example/x", "https://evil.example", "/api/members"]) {
    await w.call("/auth/start-form", { method: "POST", form: { tenant: "northwind", email: "sam+owner@northwindit.com", next: evil } });
    l = new URL(/https:\/\/\S+/.exec(w.mail.at(-1).text)[0]);
    assert.equal(l.searchParams.get("next"), null, evil);
    l.searchParams.set("next", evil);
    assert.equal((await w.call(l.pathname + l.search)).headers.get("location"), "/", evil);
  }
});

test("a client that asks for a client secret (Gemini) gets one and can sign in with it in the header or the form", async () => {
  // 28 Nov: Gemini's connector said "Automatic registration with this server failed": it registers asking for
  // client_secret_basic or client_secret_post, and the Brain only offered public clients.
  const w = setup();
  const md = await (await w.call("/.well-known/oauth-authorization-server")).json();
  assert.deepEqual(md.token_endpoint_auth_methods_supported, ["none", "client_secret_basic", "client_secret_post"]);
  assert.equal((await w.call("/.well-known/openid-configuration")).status, 200);
  for (const method of ["client_secret_basic", "client_secret_post"]) {
    const reg = await (await w.call("/oauth/register", { method: "POST", json: { client_name: "Gemini", redirect_uris: [REDIRECT], token_endpoint_auth_method: method } })).json();
    assert.equal(reg.token_endpoint_auth_method, method);
    assert.ok(reg.client_secret && reg.client_secret.length >= 32);
    assert.ok(reg.client_secret_expires_at > Date.now() / 1000 + 80 * 86400, "a secret expiring at 0 can read as already expired");
    const verifier = b64u(randomBytes(32)), challenge = b64u(createHash("sha256").update(verifier).digest());
    const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256" }).toString();
    const allow = await w.call(`/oauth/authorize?${q}`, { method: "POST", cookie: await w.session(), form: { decision: "allow" }, headers: { origin: ORIGIN } });
    const code = new URL(allow.headers.get("location")).searchParams.get("code");
    const form = { grant_type: "authorization_code", code, redirect_uri: REDIRECT, code_verifier: verifier };
    const r = method === "client_secret_basic"
      ? await w.call("/oauth/token", { method: "POST", form, headers: { authorization: "Basic " + Buffer.from(`${encodeURIComponent(reg.client_id)}:${encodeURIComponent(reg.client_secret)}`).toString("base64") } })
      : await w.call("/oauth/token", { method: "POST", form: { ...form, client_id: reg.client_id, client_secret: reg.client_secret } });
    assert.equal(r.status, 200, method + ": " + await r.clone().text());
    assert.equal((await r.json()).token_type, "Bearer");
  }
  // A client registered public still registers as before, with no secret.
  const pub = await (await w.call("/oauth/register", { method: "POST", json: { client_name: "Claude", redirect_uris: [REDIRECT] } })).json();
  assert.equal(pub.token_endpoint_auth_method, "none");
  assert.equal(pub.client_secret, undefined);
});

test("a client in a browser (Gemini) can reach discovery, registration, the token endpoint and /mcp across origins", async () => {
  // 28 Nov: Gemini failed before any sign-in page. Its browser-side calls were refused: OPTIONS answered 404 and no
  // response carried Access-Control-Allow-Origin. These endpoints use bearer tokens, never cookies, so * is safe.
  const w = setup();
  const pre = (path) => w.call(path, { method: "OPTIONS", headers: { origin: "https://gemini.google.com", "access-control-request-method": "POST", "access-control-request-headers": "content-type,authorization,mcp-protocol-version" } });
  for (const p of ["/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp", "/.well-known/openid-configuration", "/oauth/register", "/oauth/token", "/mcp"]) {
    const r = await pre(p);
    assert.equal(r.status, 204, p);
    assert.equal(r.headers.get("access-control-allow-origin"), "*", p);
    assert.match(r.headers.get("access-control-allow-headers") || "", /authorization/i, p);
  }
  const md = await w.call("/.well-known/oauth-authorization-server", { headers: { origin: "https://gemini.google.com" } });
  assert.equal(md.headers.get("access-control-allow-origin"), "*");
  const reg = await w.call("/oauth/register", { method: "POST", json: { client_name: "Gemini", redirect_uris: [REDIRECT] } });
  assert.equal(reg.headers.get("access-control-allow-origin"), "*");
  const mcp = await w.rpc(undefined, "initialize", {});
  assert.equal(mcp.status, 401);
  assert.equal(mcp.headers.get("access-control-allow-origin"), "*");
  assert.match(mcp.headers.get("access-control-expose-headers") || "", /www-authenticate/i);
  // The consent page signs in with a cookie, so it stays same-origin only.
  assert.equal((await pre("/oauth/authorize")).headers.get("access-control-allow-origin"), null);
});

test("registration hands out a short client id, kept in the bucket, and an old self-contained id still works", async () => {
  // 28 Nov: Gemini connects to the CRM's MCP (client ids like sZ8v9eGPzTdLFriV) but not to the Brain, whose id was
  // the whole registration encoded, about 120 characters and longer with Google's redirect address.
  const w = setup();
  const m = new Map();
  w.env.FILES = { async put(k, v) { m.set(k, await new Response(v).text()); }, async get(k) { return m.has(k) ? { text: async () => m.get(k) } : null; }, async delete(k) { m.delete(k); } };
  const reg = await (await w.call("/oauth/register", { method: "POST", json: { client_name: "Gemini", redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_basic" } })).json();
  assert.match(reg.client_id, /^c_[A-Za-z0-9_-]{16,24}$/);
  assert.ok([...m.keys()].some((k) => k.startsWith("oauth-clients/")));
  const { code } = await (async () => {
    const verifier = b64u(randomBytes(32)), challenge = b64u(createHash("sha256").update(verifier).digest());
    const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256" }).toString();
    const allow = await w.call(`/oauth/authorize?${q}`, { method: "POST", cookie: await w.session(), form: { decision: "allow" }, headers: { origin: ORIGIN } });
    assert.equal(allow.status, 302);
    const code = new URL(allow.headers.get("location")).searchParams.get("code");
    const tok = await w.exchange({ grant_type: "authorization_code", code, client_id: reg.client_id, redirect_uri: REDIRECT, code_verifier: verifier });
    assert.equal(tok.status, 200);
    return { code };
  })();
  assert.ok(code);
  // An unknown short id is refused, and a redirect it did not register is refused.
  const bad = new URLSearchParams({ response_type: "code", client_id: "c_doesnotexist000000", redirect_uri: REDIRECT, code_challenge: "a".repeat(43), code_challenge_method: "S256" }).toString();
  assert.equal((await w.call(`/oauth/authorize?${bad}`, { cookie: await w.session() })).status, 400);
  // Clients registered before this change keep connecting with their long ids (the connect helper registers with no bucket).
  delete w.env.FILES;
  const old = await w.connect({ name: "Claude" });
  assert.ok(old.reg.client_id.startsWith("eyJ"));
});

test("every tool's input schema is one Gemini accepts: no empty objects and no numeric bounds", async () => {
  const { TOOLS } = await import("../src/mcp.js");
  const bad = [];
  const walk = (s, at) => {
    if (!s || typeof s !== "object") return;
    if (s.type === "object" && !Object.keys(s.properties || {}).length) bad.push(at + " is an object with no properties");
    for (const k of ["minimum", "maximum", "anyOf", "oneOf", "allOf", "$ref"]) if (k in s) bad.push(at + " uses " + k);
    for (const [k, v] of Object.entries(s.properties || {})) walk(v, at + "." + k);
    if (s.items) walk(s.items, at + "[]");
  };
  for (const t of TOOLS) walk(t.inputSchema, t.name);
  assert.deepEqual(bad, []);
});

test("the consent page lets the browser follow a redirect address that forwards on (Gemini), not only its first hop", async () => {
  // 28 Nov: Allow on the consent page did nothing for Gemini. Its redirect address (oauth-redirect.googleusercontent.com)
  // forwards to Gemini, and Chrome applies form-action to every hop, so the second was blocked.
  const w = setup();
  const reg = await (await w.call("/oauth/register", { method: "POST", json: { client_name: "Gemini", redirect_uris: [REDIRECT] } })).json();
  const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: "a".repeat(43), code_challenge_method: "S256" }).toString();
  const r = await w.call(`/oauth/authorize?${q}`, { cookie: await w.session() });
  assert.equal(r.status, 200);
  const fa = /form-action ([^;]+)/.exec(r.headers.get("content-security-policy"))[1].split(/\s+/);
  assert.ok(fa.includes("'self'") && fa.includes("https:"), fa.join(" "));
});

test("the consent page lets the browser follow a redirect that forwards on to a local app (Cursor)", async () => {
  // 8 Dec: Allow and Deny did nothing for Cursor. Its callback (www.cursor.com, then cursor.com) forwards to the
  // app listening on http://localhost:8787/callback, and form-action held only 'self' and https:, so Chrome blocked that hop.
  const w = setup();
  const cursor = "https://www.cursor.com/agents/mcp/oauth/callback";
  const reg = await (await w.call("/oauth/register", { method: "POST", json: { client_name: "Cursor", redirect_uris: [cursor] } })).json();
  const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: cursor, code_challenge: "a".repeat(43), code_challenge_method: "S256" }).toString();
  const r = await w.call(`/oauth/authorize?${q}`, { cookie: await w.session() });
  assert.equal(r.status, 200);
  const fa = /form-action ([^;]+)/.exec(r.headers.get("content-security-policy"))[1].split(/\s+/);
  for (const s of ["'self'", "https:", "http://localhost:*", "http://127.0.0.1:*"]) assert.ok(fa.includes(s), `${s} missing from: ${fa.join(" ")}`);
  // Only the consent page widens it: the sign-in page keeps its own list.
  const signin = await w.call(`/oauth/authorize?${q}`);
  assert.ok(!/localhost/.test(signin.headers.get("content-security-policy")));
});

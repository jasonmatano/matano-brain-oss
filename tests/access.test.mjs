// Sign-in through Cloudflare Access (P36). The Worker checks the Access token
// itself: signature, issuer, audience, expiry, and that the address is a member.
import test from "node:test";
import assert from "node:assert/strict";
import { respond } from "../src/index.js";
import { forgetAccessKeys } from "../src/access.js";
import { world } from "./helpers/d1.mjs";

const TEAM = "example.cloudflareaccess.com", AUD = "aud-tag-123";
const b64u = (bytes) => Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function keys() {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { pair, jwk: { ...pub, kid: "k1", alg: "RS256" } };
}
async function sign(pair, claims, kid = "k1") {
  const head = b64u(JSON.stringify({ alg: "RS256", kid, typ: "JWT" })), body = b64u(JSON.stringify(claims));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64u(new Uint8Array(sig))}`;
}
const now = () => Math.floor(Date.now() / 1000);
const good = (over = {}) => ({ iss: `https://${TEAM}`, aud: [AUD], email: "Sam@Example.com", exp: now() + 600, iat: now(), ...over });

async function setup() {
  forgetAccessKeys();
  const { d, env } = world();
  delete env.DEV_AUTH;
  Object.assign(env, { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ACCESS_TENANT: "northwind", BRAIN_ORIGIN: "https://board.example.com" });
  d.prepare("INSERT INTO members (tenant_id, email, name, role) VALUES ('northwind', 'sam@example.com', 'Sam', 'owner'), ('northwind', 'bot@example.com', 'Bot', 'assistant')").run();
  const k = await keys();
  let certs = 0;
  const fetcher = async (u) => { assert.equal(u, `https://${TEAM}/cdn-cgi/access/certs`); certs++; return new Response(JSON.stringify({ keys: [k.jwk] })); };
  const call = (path, headers = {}, init = {}) => respond(new Request("https://board.example.com" + path, { headers, ...init }), env, { fetcher });
  return { d, env, k, call, certs: () => certs };
}

test("a valid Access token signs a member in, from the header or the cookie, and the keys are fetched once", async () => {
  const { k, call, certs } = await setup();
  const jwt = await sign(k.pair, good());
  const me = await (await call("/api/me", { "cf-access-jwt-assertion": jwt })).json();
  assert.deepEqual([me.email, me.role, me.tenant, me.logout], ["sam@example.com", "owner", "northwind", `https://${TEAM}/cdn-cgi/access/logout`]);
  assert.equal((await call("/api/me", { cookie: `other=1; CF_Authorization=${jwt}` })).status, 200);
  const page = await call("/");
  assert.match(await page.text(), /href="\/cdn-cgi\/access\/login\/board\.example\.com">Sign in with Google/);
  assert.doesNotMatch(await (await call("/")).text(), /Email me a link/, "the emailed link is offered with Access in front");
  assert.match(await (await call("/", { cookie: `CF_Authorization=${jwt}` })).text(), /<script src="\/board\.js">/);
  assert.equal(certs(), 1);
});

test("a token that does not check out is nobody: wrong key, issuer, audience, expired, or not a member", async () => {
  const { k, call } = await setup();
  const other = await keys();
  const bad = [
    await sign(other.pair, good()),
    await sign(k.pair, good({ iss: "https://evil.cloudflareaccess.com" })),
    await sign(k.pair, good({ aud: ["someone-else"] })),
    await sign(k.pair, good({ exp: now() - 5 })),
    await sign(k.pair, good(), "unknown-kid"),
    "not.a.token",
  ];
  for (const jwt of bad) assert.equal((await call("/api/me", { "cf-access-jwt-assertion": jwt })).status, 401, jwt.slice(0, 20));
  // A real Access login for somebody who is not a member, or an assistant, is refused by name.
  const stranger = await call("/", { "cf-access-jwt-assertion": await sign(k.pair, good({ email: "stranger@example.com" })) });
  assert.equal(stranger.status, 403);
  assert.match(await stranger.text(), /stranger@example\.com is not a member/);
  assert.equal((await call("/api/me", { "cf-access-jwt-assertion": await sign(k.pair, good({ email: "bot@example.com" })) })).status, 403);
});

test("with Access in front the emailed link is off, and signing out goes to Access", async () => {
  const { k, call } = await setup();
  const r = await call("/auth/start", { "content-type": "application/json" }, { method: "POST", body: JSON.stringify({ tenant: "northwind", email: "sam@example.com" }) });
  assert.equal(r.status, 410);
  const out = await call("/auth/signout", { "content-type": "application/json", "cf-access-jwt-assertion": await sign(k.pair, good()) }, { method: "POST", body: "{}" });
  assert.equal((await out.json()).logout, `https://${TEAM}/cdn-cgi/access/logout`);
});

test("the mark is served to anybody, as SVG and as a PNG for a phone", async () => {
  const { call } = await setup();
  const svg = await call("/icon.svg");
  assert.equal(svg.headers.get("content-type"), "image/svg+xml");
  assert.match(await svg.text(), /^<svg /);
  const png = new Uint8Array(await (await call("/apple-touch-icon.png")).arrayBuffer());
  assert.deepEqual([...png.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test("ACCESS_AUD may name several applications; a token for any of them is taken, any other is not", async () => {
  const { env, k, call } = await setup();
  env.ACCESS_AUD = "other-app, " + AUD;
  assert.equal((await call("/api/me", { "cf-access-jwt-assertion": await sign(k.pair, good()) })).status, 200);
  assert.equal((await call("/api/me", { "cf-access-jwt-assertion": await sign(k.pair, good({ aud: ["other-app"] })) })).status, 200);
  assert.equal((await call("/api/me", { "cf-access-jwt-assertion": await sign(k.pair, good({ aud: ["third-app"] })) })).status, 401);
});

test("pages link the mark by its fingerprint, so a new drawing replaces the cached one", async () => {
  const { ICON_V } = await import("../src/icon.js");
  const { BOARD_HTML } = await import("../src/board.js");
  const { call } = await setup();
  assert.match(ICON_V, /^[0-9a-f]{8}$/);
  for (const page of [BOARD_HTML, await (await call("/")).text()]) {
    assert.ok(page.includes(`href="/icon.svg?v=${ICON_V}"`), "favicon link carries the fingerprint");
    assert.ok(page.includes(`href="/apple-touch-icon.png?v=${ICON_V}"`), "phone icon link carries the fingerprint");
    assert.doesNotMatch(page, /"\/icon\.svg"|"\/apple-touch-icon\.png"/, "no bare icon address is left to go stale");
  }
  assert.match((await call(`/icon.svg?v=${ICON_V}`)).headers.get("cache-control"), /immutable/);
  assert.equal((await call("/icon.svg?v=old")).headers.get("cache-control"), "public, max-age=3600");
  assert.equal((await call("/favicon.ico")).headers.get("cache-control"), "public, max-age=3600");
});

test("on a new install, Access lets the first owner in and makes the workspace; a stranger makes nothing", async () => {
  const { d, env, k, call } = await setup();
  Object.assign(env, { ACCESS_TENANT: "newco", FIRST_WORKSPACE: "newco", FIRST_OWNER: "first@example.com" });
  const as = async (email) => call("/api/me", { "cf-access-jwt-assertion": await sign(k.pair, good({ email })) });
  assert.equal((await as("stranger@example.com")).status, 403);
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM tenants WHERE id = 'newco'").get().n, 0);
  const me = await (await as("First@Example.com")).json();
  assert.deepEqual([me.tenant, me.email, me.role], ["newco", "first@example.com", "owner"]);
  d.exec("UPDATE members SET removed_at = datetime('now') WHERE tenant_id = 'newco'");
  assert.equal((await as("first@example.com")).status, 403, "a removed owner was put back");
});

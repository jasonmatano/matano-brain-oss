// Sign in with Google (P9): OpenID Connect, authorization code with PKCE.
//
// Google proves the address; the workspace's member list decides who gets in.
// Nobody is created by signing in: an address that is not a member of the
// workspace gets the same "not a member" answer an emailed link gives.
//
// No state is written before Google answers. The workspace, the PKCE verifier,
// the nonce and where to go next travel in a short-lived HttpOnly cookie that
// is signed with a key derived from GOOGLE_CLIENT_SECRET, so it can be neither
// read by the page nor forged. The callback checks:
//   the cookie's signature and age, and that `state` matches it;
//   the ID token's RS256 signature against Google's published keys;
//   iss is Google, aud is our client id, it has not expired, the nonce matches;
//   email_verified is true.
// Only then does it open a session, through auth.js like an emailed link.
import { dbFor } from "./db.js";
import { HttpError } from "./cards.js";
import { firstRun } from "./firstrun.js";
import { newToken, openSession, safeNext } from "./auth.js";

export const STATE_COOKIE = "brain_google";
const STATE_SECONDS = 600;
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const TENANT = /^[a-z0-9][a-z0-9-]{0,62}$/;

const enc = new TextEncoder();
const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const b64uText = (s) => b64u(enc.encode(s));
const textOf = (s) => new TextDecoder().decode(unb64u(s));

/** Configured when the client id, its secret and our own address are all set. */
export const googleReady = (env) => Boolean(env && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.BRAIN_ORIGIN);
const redirectUri = (env) => `${env.BRAIN_ORIGIN.replace(/\/+$/, "")}/auth/google/callback`;

async function stateKey(env) {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(`brain google state:${env.GOOGLE_CLIENT_SECRET}`));
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function seal(env, obj) {
  const body = b64uText(JSON.stringify(obj));
  const sig = await crypto.subtle.sign("HMAC", await stateKey(env), enc.encode(body));
  return `${body}.${b64u(sig)}`;
}
async function unseal(env, value) {
  const [body, sig, extra] = String(value || "").split(".");
  if (!body || !sig || extra !== undefined) return null;
  let ok = false;
  try { ok = await crypto.subtle.verify("HMAC", await stateKey(env), unb64u(sig), enc.encode(body)); } catch { ok = false; }
  if (!ok) return null;
  try { return JSON.parse(textOf(body)); } catch { return null; }
}

const cookieHeader = (value, maxAge) => `${STATE_COOKIE}=${value}; Path=/auth/google; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
export const clearStateCookie = () => cookieHeader("", 0);

function readCookie(request, name) {
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

/** GET /auth/google?tenant=&next= : where to send the browser, and the cookie to set. */
export async function googleStart(env, tenantIn, nextIn, now = Date.now()) {
  if (!googleReady(env)) throw new HttpError(503, "Google sign-in is not configured");
  const tenant = String(tenantIn || "").trim().toLowerCase();
  if (!TENANT.test(tenant)) throw new HttpError(400, "enter your workspace name");
  const verifier = newToken() + newToken();
  const challenge = b64u(await crypto.subtle.digest("SHA-256", enc.encode(verifier)));
  const st = { t: tenant, s: newToken(), v: verifier, n: newToken(), x: safeNext(nextIn), e: now + STATE_SECONDS * 1000 };
  const u = new URL(AUTH_URL);
  u.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri(env), response_type: "code", scope: "openid email",
    state: st.s, nonce: st.n, code_challenge: challenge, code_challenge_method: "S256", prompt: "select_account",
  }).toString();
  return { location: u.toString(), cookie: cookieHeader(await seal(env, st), STATE_SECONDS) };
}

let certCache = { at: 0, keys: null };
async function googleKeys(fetcher, now) {
  if (certCache.keys && now - certCache.at < 3600_000) return certCache.keys;
  const r = await fetcher(CERTS_URL);
  if (!r.ok) throw new HttpError(502, "could not reach Google to check the sign-in");
  const { keys } = await r.json();
  certCache = { at: now, keys: Array.isArray(keys) ? keys : [] };
  return certCache.keys;
}
/** Tests only: forget Google's keys so a new set is fetched. */
export const forgetGoogleKeys = () => { certCache = { at: 0, keys: null }; };

/** Checks an ID token completely. Returns its claims, or throws 401. */
export async function verifyIdToken(env, idToken, nonce, fetcher, now = Date.now()) {
  const bad = (why) => new HttpError(401, `Google sign-in could not be confirmed (${why})`);
  const parts = String(idToken || "").split(".");
  if (parts.length !== 3) throw bad("malformed token");
  let header, claims;
  try { header = JSON.parse(textOf(parts[0])); claims = JSON.parse(textOf(parts[1])); } catch { throw bad("malformed token"); }
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw bad("unexpected algorithm");
  const jwk = (await googleKeys(fetcher, now)).find((k) => k.kid === header.kid);
  if (!jwk) throw bad("unknown key");
  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, unb64u(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw bad("bad signature");
  if (!ISSUERS.includes(claims.iss)) throw bad("wrong issuer");
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(env.GOOGLE_CLIENT_ID)) throw bad("wrong audience");
  if (typeof claims.exp !== "number" || claims.exp * 1000 < now - 60_000) throw bad("expired");
  if (typeof nonce !== "string" || claims.nonce !== nonce) throw bad("nonce mismatch");
  if (claims.email_verified !== true || typeof claims.email !== "string") throw bad("email not verified");
  return claims;
}

/** GET /auth/google/callback : spends the state cookie, checks Google's answer, opens a session. */
export async function googleFinish(env, request, url, fetcher = fetch, now = Date.now()) {
  if (!googleReady(env)) throw new HttpError(503, "Google sign-in is not configured");
  const st = await unseal(env, readCookie(request, STATE_COOKIE));
  if (!st || typeof st.e !== "number" || st.e < now) throw new HttpError(400, "that sign-in took too long or started elsewhere; try again");
  if (url.searchParams.get("error")) throw new HttpError(403, "Google sign-in was cancelled");
  if (!url.searchParams.get("state") || url.searchParams.get("state") !== st.s) throw new HttpError(400, "that sign-in did not start here; try again");
  const code = url.searchParams.get("code");
  if (!code) throw new HttpError(400, "Google sent no code; try again");
  const r = await fetcher(TOKEN_URL, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri(env), grant_type: "authorization_code", code_verifier: st.v }).toString(),
  });
  if (!r.ok) throw new HttpError(401, "Google did not accept the sign-in; try again");
  const { id_token: idToken } = await r.json();
  const claims = await verifyIdToken(env, idToken, st.n, fetcher, now);
  const db = dbFor(env, st.t);
  const email = claims.email.trim().toLowerCase();
  if (!(await db.tenant()) && !(await firstRun(env, db, email))) throw new HttpError(403, "that address is not a member of this board");
  const session = await openSession(db, st.t, email, "google");
  return { ...session, next: st.x || "/" };
}

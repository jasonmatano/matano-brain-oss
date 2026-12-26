// OAuth 2.1 for the MCP connector (P5): discovery, open registration,
// authorize with consent, and the token endpoint. Public clients, PKCE S256
// only, no client secrets.
//
// A client_id is the client's registration itself, base64url JSON
// {n: name, r: [redirect URIs]}, so nothing is stored at registration; the
// authorize step checks the redirect URI against the list inside it. Codes and
// tokens are `<tenant>.<secret>`, stored as the SHA-256 of the secret.
// Access tokens live an hour; refresh tokens 30 days and are replaced on use.
// A token acts as the person who approved it, as `<email> via <client>`, and
// never reaches members or tokens.
import { dbFor } from "./db.js";
import { HttpError } from "./cards.js";
import { newToken, hashToken } from "./auth.js";
import { canKeepClients, putClient, getClient } from "./files.js";

const CODE_MINUTES = 5;
const ACCESS_SECONDS = 3600;
const REFRESH_DAYS = 30;

const b64u = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));

export function origin(env) {
  if (!env.BRAIN_ORIGIN) throw new HttpError(503, "OAuth is not configured");
  return env.BRAIN_ORIGIN.replace(/\/+$/, "");
}

export const protectedResource = (env) => ({ resource: `${origin(env)}/mcp`, authorization_servers: [origin(env)], bearer_methods_supported: ["header"] });
export const serverMetadata = (env) => ({
  issuer: origin(env),
  authorization_endpoint: `${origin(env)}/oauth/authorize`,
  token_endpoint: `${origin(env)}/oauth/token`,
  registration_endpoint: `${origin(env)}/oauth/register`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  // Public clients (none) are the norm. Some clients (Gemini) will only register as confidential, so a secret is
  // issued on request; see register below.
  token_endpoint_auth_methods_supported: ["none", "client_secret_basic", "client_secret_post"],
});

/** https anywhere, http only to this machine (a desktop client's loopback). */
export function goodRedirect(u) {
  let url;
  try { url = new URL(u); } catch { return false; }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

export async function register(input, env = {}) {
  const uris = input && Array.isArray(input.redirect_uris) ? input.redirect_uris : [];
  if (!uris.length || uris.length > 5 || !uris.every((u) => typeof u === "string" && u.length <= 500 && goodRedirect(u))) {
    throw new HttpError(400, "redirect_uris: one to five https URLs, or http to localhost", { error: "invalid_redirect_uri" });
  }
  const name = typeof input.client_name === "string" && input.client_name.trim() ? input.client_name.trim().slice(0, 80) : "An MCP client";
  const out = {
    client_id: b64u(JSON.stringify({ n: name, r: uris })),
    client_name: name, redirect_uris: uris,
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none",
  };
  // A client that will only work as a confidential client (Gemini asks for client_secret_basic or _post, and gives up
  // on "none") is issued a secret, as RFC 7591 allows. The Brain keeps no client records, so the secret is not
  // checked at the token endpoint: what protects a code is the same as for a public client, PKCE S256 and the
  // registered redirect URI, both required on every exchange.
  // A short id, like other servers hand out (P98), with the registration kept in the bucket. Gemini connects to
  // servers with short ids and failed on the Brain's, which was the whole registration encoded (about 120
  // characters, more with Google's redirect). Without a bucket the self-contained id is still issued.
  if (canKeepClients(env)) {
    const raw = new Uint8Array(15); crypto.getRandomValues(raw);
    out.client_id = "c_" + btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    await putClient(env, out.client_id, { n: name, r: uris, at: new Date().toISOString() });
  }
  if (["client_secret_basic", "client_secret_post"].includes(input.token_endpoint_auth_method)) {
    const raw = new Uint8Array(32); crypto.getRandomValues(raw);
    const now = Math.floor(Date.now() / 1000);
    // The expiry is 90 days out rather than 0 ("never"), as the CRM's server gives: a client may read 0 as already
    // expired (P99). The secret is not checked, so nothing stops working when it passes.
    Object.assign(out, { token_endpoint_auth_method: input.token_endpoint_auth_method, client_secret: btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
      client_id_issued_at: now, client_secret_issued_at: now, client_secret_expires_at: now + 90 * 86400 });
  }
  return out;
}

export async function readClient(clientId, env = {}) {
  try {
    if (typeof clientId !== "string" || clientId.length > 4000) throw new Error();
    let c;
    if (/^c_[A-Za-z0-9_-]{16,24}$/.test(clientId)) {
      c = await getClient(env, clientId);
      if (!c) throw new Error();
    } else c = JSON.parse(unb64u(clientId));
    if (typeof c.n !== "string" || !Array.isArray(c.r) || !c.r.every((u) => typeof u === "string" && goodRedirect(u))) throw new Error();
    return { name: c.n.slice(0, 80), redirects: c.r };
  } catch { throw new HttpError(400, "unknown client"); }
}

/** The authorize request, checked. Errors here are shown, never redirected, until the redirect URI is trusted. */
export async function readAuthorize(params, env = {}) {
  const client = await readClient(params.get("client_id"), env);
  const redirect = params.get("redirect_uri") || (client.redirects.length === 1 ? client.redirects[0] : "");
  if (!client.redirects.includes(redirect)) throw new HttpError(400, "that redirect_uri is not one this client registered");
  if (params.get("response_type") !== "code") throw new HttpError(400, "response_type must be code");
  const challenge = params.get("code_challenge") || "";
  if (params.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw new HttpError(400, "PKCE S256 is required");
  return { client, clientId: params.get("client_id"), redirect, challenge, state: params.get("state") };
}

async function record(db, email, why) {
  const r = await db.run("INSERT INTO auth_events (tenant_id, email, kind) VALUES (?1, ?2, 'token')", email);
  const id = r.meta.last_row_id;
  return (state) => db.run("UPDATE auth_events SET state = ?2, why = ?3 WHERE tenant_id = ?1 AND id = ?4", state, why, id);
}

/** The person approved: make a code and return the redirect. */
export async function approve(env, who, req) {
  if (who.role === "assistant") throw new HttpError(403, "an assistant cannot approve a connector");
  const db = dbFor(env, who.tenant);
  const close = await record(db, who.actor, `oauth approve ${req.client.name}`);
  const secret = newToken();
  await db.run(
    `INSERT INTO oauth_codes (tenant_id, code_hash, email, client_name, client_id_hash, redirect_uri, challenge, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, datetime('now', '+${CODE_MINUTES} minutes'))`,
    await hashToken(secret), who.actor, req.client.name, await hashToken(req.clientId), req.redirect, req.challenge);
  await close("done");
  const to = new URL(req.redirect);
  to.searchParams.set("code", `${who.tenant}.${secret}`);
  if (req.state) to.searchParams.set("state", req.state);
  to.searchParams.set("iss", origin(env));
  return to.toString();
}

const oauthError = (error, description, status = 400) => new HttpError(status, description, { error, error_description: description });

function split(value) {
  const s = typeof value === "string" ? value : "";
  const dot = s.indexOf(".");
  if (dot < 1) return null;
  return { tenant: s.slice(0, dot), secret: s.slice(dot + 1) };
}

async function s256(verifier) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(d))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function issue(db, tenant, { email, client_name, client_id_hash, grant_id }) {
  const access = newToken();
  const refresh = newToken();
  await db.batch([
    [`INSERT INTO oauth_tokens (tenant_id, token_hash, kind, grant_id, email, client_name, client_id_hash, expires_at) VALUES (?1, ?2, 'access', ?3, ?4, ?5, ?6, datetime('now', '+${ACCESS_SECONDS} seconds'))`,
      await hashToken(access), grant_id, email, client_name, client_id_hash],
    [`INSERT INTO oauth_tokens (tenant_id, token_hash, kind, grant_id, email, client_name, client_id_hash, expires_at) VALUES (?1, ?2, 'refresh', ?3, ?4, ?5, ?6, datetime('now', '+${REFRESH_DAYS} days'))`,
      await hashToken(refresh), grant_id, email, client_name, client_id_hash],
  ]);
  return { access_token: `${tenant}.${access}`, token_type: "Bearer", expires_in: ACCESS_SECONDS, refresh_token: `${tenant}.${refresh}` };
}

/** POST /oauth/token, form encoded. */
export async function token(env, form) {
  const grant = form.get("grant_type");
  const clientId = form.get("client_id") || "";
  if (grant === "authorization_code") {
    const code = split(form.get("code"));
    if (!code) throw oauthError("invalid_grant", "that code is not valid");
    let db;
    try { db = dbFor(env, code.tenant); } catch { throw oauthError("invalid_grant", "that code is not valid"); }
    // One UPDATE spends it, so a replayed code finds nothing.
    const row = await db.first(
      "UPDATE oauth_codes SET used_at = datetime('now') WHERE tenant_id = ?1 AND code_hash = ?2 AND used_at IS NULL AND expires_at > datetime('now') RETURNING email, client_name, client_id_hash, redirect_uri, challenge",
      await hashToken(code.secret));
    if (!row) throw oauthError("invalid_grant", "that code has expired or was already used");
    if (row.client_id_hash !== await hashToken(clientId)) throw oauthError("invalid_grant", "that code was issued to another client");
    if (row.redirect_uri !== form.get("redirect_uri")) throw oauthError("invalid_grant", "redirect_uri does not match");
    const verifier = form.get("code_verifier") || "";
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || await s256(verifier) !== row.challenge) throw oauthError("invalid_grant", "code_verifier does not match");
    return issue(db, code.tenant, { ...row, grant_id: crypto.randomUUID() });
  }
  if (grant === "refresh_token") {
    const r = split(form.get("refresh_token"));
    if (!r) throw oauthError("invalid_grant", "that refresh token is not valid");
    let db;
    try { db = dbFor(env, r.tenant); } catch { throw oauthError("invalid_grant", "that refresh token is not valid"); }
    const row = await db.first(
      "UPDATE oauth_tokens SET revoked_at = datetime('now') WHERE tenant_id = ?1 AND token_hash = ?2 AND kind = 'refresh' AND revoked_at IS NULL AND expires_at > datetime('now') RETURNING email, client_name, client_id_hash, grant_id",
      await hashToken(r.secret));
    if (!row) throw oauthError("invalid_grant", "that refresh token has expired or was already used");
    if (row.client_id_hash !== await hashToken(clientId)) throw oauthError("invalid_grant", "that refresh token belongs to another client");
    return issue(db, r.tenant, row);
  }
  throw oauthError("unsupported_grant_type", "grant_type is authorization_code or refresh_token");
}

/** The caller an OAuth access token names, for /mcp. Null when there is no Bearer header. */
export async function oauthCaller(request, env) {
  const h = request.headers.get("authorization") || "";
  if (!/^Bearer\s/i.test(h)) return null;
  const t = split(h.replace(/^Bearer\s+/i, "").trim());
  let db;
  try { if (!t) throw new Error(); db = dbFor(env, t.tenant); } catch { return null; }
  const row = await db.first(
    "SELECT o.email, o.client_name, m.role FROM oauth_tokens o JOIN members m ON m.tenant_id = ?1 AND m.email = o.email AND m.removed_at IS NULL WHERE o.tenant_id = ?1 AND o.token_hash = ?2 AND o.kind = 'access' AND o.revoked_at IS NULL AND o.expires_at > datetime('now')",
    await hashToken(t.secret));
  if (!row || row.role === "assistant") return null;
  return { tenant: t.tenant, actor: `${row.email} via ${row.client_name}`.slice(0, 200), role: "member", scope: "cards" };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** The consent page. Every value is escaped; it carries no script. */
export function consentPage(who, req, query) {
  const host = new URL(req.redirect).host;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Allow access</title>
<style>body{font:15px/1.5 system-ui,sans-serif;background:#F5F7FA;color:#0B2545;margin:0}main{max-width:440px;margin:12vh auto;background:#fff;padding:24px;border-radius:12px}button{font:inherit;padding:8px 14px;border-radius:6px;border:1px solid #2E7CF6;background:#2E7CF6;color:#fff}button.no{background:#fff;color:#0B2545}</style></head>
<body><main><h1>Allow ${esc(req.client.name)}?</h1>
<p>It will read and change cards on the board <strong>${esc(who.tenant)}</strong> as <strong>${esc(who.actor)}</strong>. It cannot manage members or tokens.</p>
<p>It will be sent back to <strong>${esc(host)}</strong>.</p>
<form method="post" action="/oauth/authorize?${esc(query)}"><button name="decision" value="allow">Allow</button> <button class="no" name="decision" value="deny">Deny</button></form>
</main></body></html>`;
}


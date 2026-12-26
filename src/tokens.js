// Per-assistant API tokens (P4).
//
// A token is `brain.<tenant>.<secret>`, sent as `Authorization: Bearer ...`.
// Only the SHA-256 of the secret is stored; the whole token is returned once,
// by createToken, and never again. A token acts as one assistant member, and
// stops working when it is revoked or that member is removed or changes role.
import { dbFor } from "./db.js";
import { HttpError } from "./cards.js";
import { newToken, hashToken, cleanEmail } from "./auth.js";

// "wake" is the watcher's: only the wake check. It is made by src/watchtoken.js, never here, so it is never shown.
export const SCOPES = ["cards", "export"];

async function record(db, email, why) {
  const r = await db.run("INSERT INTO auth_events (tenant_id, email, kind) VALUES (?1, ?2, 'token')", email);
  const id = r.meta.last_row_id;
  return (state) => db.run("UPDATE auth_events SET state = ?2, why = ?3 WHERE tenant_id = ?1 AND id = ?4", state, why, id);
}

const shape = (r) => ({ id: r.id, email: r.email, label: r.label, scope: r.scope, created_at: r.created_at, created_by: r.created_by, last_used_at: r.last_used_at, revoked_at: r.revoked_at });

export async function listTokens(db) {
  return (await db.all("SELECT * FROM api_tokens WHERE tenant_id = ?1 ORDER BY created_at DESC, id")).map(shape);
}

const insert = (db, t) => db.run(
  "INSERT INTO api_tokens (tenant_id, id, token_hash, email, label, scope, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
  t.id, t.hash, t.email, t.label, t.scope, t.actor);

export const tokenByHash = (db, hash) => db.first("SELECT id, revoked_at FROM api_tokens WHERE tenant_id = ?1 AND token_hash = ?2", hash);

/** Keep a token whose secret was made elsewhere: only its hash ever reaches the Brain. */
export async function recordToken(db, actor, { id, hash, email, label, scope }) {
  const close = await record(db, email, `create ${scope} by ${actor}`);
  await insert(db, { id, hash, email, label, scope, actor });
  await close("done");
}

export async function createToken(db, actor, input) {
  const email = cleanEmail(input && input.email);
  const scope = input.scope === undefined ? "cards" : input.scope;
  if (!SCOPES.includes(scope)) throw new HttpError(400, `scope is one of ${SCOPES.join(", ")}`);
  const label = typeof input.label === "string" ? input.label.slice(0, 120) : null;
  const close = await record(db, email, `create ${scope} by ${actor}`);
  const who = await db.first("SELECT role FROM members WHERE tenant_id = ?1 AND email = ?2 AND removed_at IS NULL", email);
  if (!who || who.role !== "assistant") { await close("refused"); throw new HttpError(400, "a token belongs to a member whose role is assistant"); }
  const id = newToken().slice(0, 10);
  const secret = newToken();
  await insert(db, { id, hash: await hashToken(secret), email, label, scope, actor });
  await close("done");
  const row = await db.first("SELECT * FROM api_tokens WHERE tenant_id = ?1 AND id = ?2", id);
  return { ...shape(row), token: `brain.${db.tenantId}.${secret}` };
}

export async function revokeToken(db, actor, id) {
  const row = await db.first("SELECT email FROM api_tokens WHERE tenant_id = ?1 AND id = ?2", String(id || ""));
  if (!row) throw new HttpError(404, "no such token");
  const close = await record(db, row.email, `revoke ${id} by ${actor}`);
  await db.run("UPDATE api_tokens SET revoked_at = datetime('now') WHERE tenant_id = ?1 AND id = ?2 AND revoked_at IS NULL", id);
  await close("done");
  return shape(await db.first("SELECT * FROM api_tokens WHERE tenant_id = ?1 AND id = ?2", id));
}

/** The caller a Bearer token names, or null when there is no Bearer header. */
export async function tokenCaller(request, env) {
  const h = request.headers.get("authorization") || "";
  if (!/^Bearer\s/i.test(h)) return null;
  const parts = h.replace(/^Bearer\s+/i, "").trim().split(".");
  if (parts.length !== 3 || parts[0] !== "brain" || !parts[2]) throw new HttpError(401, "that token is not valid");
  let db;
  try { db = dbFor(env, parts[1]); } catch { throw new HttpError(401, "that token is not valid"); }
  const row = await db.first(
    "SELECT t.id, t.email, t.scope FROM api_tokens t JOIN members m ON m.tenant_id = ?1 AND m.email = t.email AND m.removed_at IS NULL AND m.role = 'assistant' WHERE t.tenant_id = ?1 AND t.token_hash = ?2 AND t.revoked_at IS NULL",
    await hashToken(parts[2]));
  if (!row) throw new HttpError(401, "that token is not valid");
  // At most one write an hour per token, so reading the board does not write on every call.
  await db.run("UPDATE api_tokens SET last_used_at = datetime('now') WHERE tenant_id = ?1 AND id = ?2 AND (last_used_at IS NULL OR last_used_at < datetime('now', '-1 hour'))", row.id);
  return { tenant: parts[1], actor: row.email, role: "assistant", scope: row.scope, token: row.id };
}

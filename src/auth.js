// Sign-in: an emailed link, a session cookie, and roles.
//
// A link and a session are 32 random bytes. Only their SHA-256 is stored, so
// the database cannot sign anybody in. The link is good once, for 15 minutes;
// the session for 30 days or until signed out.
//
// Roles: owner (everything, and members), member (cards), assistant (cards,
// and only by token, which is P4: an assistant never signs in by email).
//
// The link's address comes from env.BRAIN_ORIGIN, never from the request's
// Host header, so a forged Host cannot put somebody else's site in the mail.
import { dbFor } from "./db.js";
import { HttpError } from "./cards.js";
import { firstRun } from "./firstrun.js";

export const ROLES = ["owner", "member", "assistant"];
export const COOKIE = "brain_session";
const LINK_MINUTES = 15;
const SESSION_DAYS = 30;
const LINKS_PER_HOUR = 5;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const newToken = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
export async function hashToken(token) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(token)));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const cleanEmail = (v) => {
  const e = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (!EMAIL.test(e)) throw new HttpError(400, "send an email address");
  return e;
};

async function record(db, email, kind) {
  const r = await db.run("INSERT INTO auth_events (tenant_id, email, kind) VALUES (?1, ?2, ?3)", email, kind);
  const id = r.meta.last_row_id;
  return (state, why = null) => db.run("UPDATE auth_events SET state = ?2, why = ?3 WHERE tenant_id = ?1 AND id = ?4", state, why, id);
}

const member = (db, email) => db.first(
  "SELECT email, name, role FROM members WHERE tenant_id = ?1 AND email = ?2 AND removed_at IS NULL", email);

/**
 * Start a sign-in. Answers the same whether or not the address is a member, so
 * the form cannot be used to learn who is. Mail goes through `send`.
 */
/** A path we send a person back to after sign-in: only the OAuth authorize page. */
export const safeNext = (v) => (typeof v === "string" && /^\/(oauth\/authorize|watcher\/allow)\?[^\s#]{1,4000}$/.test(v) ? v : null);

export async function startSignIn(env, tenant, emailIn, { send, next = null }) {
  const email = cleanEmail(emailIn);
  if (!env.BRAIN_ORIGIN) throw new HttpError(503, "sign-in is not configured");
  const db = dbFor(env, tenant);
  if (!(await db.tenant()) && !(await firstRun(env, db, email))) return { sent: true };
  const close = await record(db, email, "link");
  const who = await member(db, email);
  if (!who || who.role === "assistant") { await close("refused", who ? "assistants sign in by token" : "not a member"); return { sent: true }; }
  const recent = await db.first(
    "SELECT COUNT(*) AS n FROM signin_links WHERE tenant_id = ?1 AND email = ?2 AND created_at > datetime('now', '-1 hour')", email);
  if (recent.n >= LINKS_PER_HOUR) { await close("refused", "too many links this hour"); return { sent: true }; }
  const token = newToken();
  await db.run(
    `INSERT INTO signin_links (tenant_id, token_hash, email, expires_at) VALUES (?1, ?2, ?3, datetime('now', '+${LINK_MINUTES} minutes'))`,
    await hashToken(token), email);
  const url = `${env.BRAIN_ORIGIN.replace(/\/+$/, "")}/auth/verify?tenant=${encodeURIComponent(tenant)}&t=${encodeURIComponent(token)}${safeNext(next) ? `&next=${encodeURIComponent(next)}` : ""}`;
  try {
    await send({ to: email, subject: "Your sign-in link", text: `Sign in to the board:\n\n${url}\n\nThe link works once, for ${LINK_MINUTES} minutes. If you did not ask for it, ignore this message.` });
  } catch (e) {
    await close("refused", "mail failed");
    throw new HttpError(502, "the sign-in mail could not be sent");
  }
  await close("done");
  return { sent: true };
}

/** Spend a link: good once, unexpired, for a current member. Returns a session token. */
export async function finishSignIn(env, tenant, token) {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) throw new HttpError(400, "that link is not valid");
  const db = dbFor(env, tenant);
  const hash = await hashToken(token);
  // One UPDATE spends it, so two clicks racing cannot both succeed.
  const spent = await db.first(
    "UPDATE signin_links SET used_at = datetime('now') WHERE tenant_id = ?1 AND token_hash = ?2 AND used_at IS NULL AND expires_at > datetime('now') RETURNING email",
    hash);
  if (!spent) throw new HttpError(400, "that link has expired or was already used; ask for a new one");
  return openSession(db, tenant, spent.email, null);
}

/**
 * A session for a current member who has proved their address: by spending an
 * emailed link, or by Google (src/google.js, `how` "google"). An assistant
 * never gets one. Recorded as a signin event either way.
 */
export async function openSession(db, tenant, email, how) {
  const close = await record(db, email, "signin");
  const who = await member(db, email);
  if (!who || who.role === "assistant") { await close("refused", how ? `${how}: not a member` : "not a member"); throw new HttpError(403, "that address is not a member of this board"); }
  const session = newToken();
  await db.run(
    `INSERT INTO sessions (tenant_id, token_hash, email, expires_at) VALUES (?1, ?2, ?3, datetime('now', '+${SESSION_DAYS} days'))`,
    await hashToken(session), who.email);
  await close("done", how);
  return { cookie: `${tenant}.${session}`, maxAge: SESSION_DAYS * 86400 };
}

function cookieValue(request) {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=");
  }
  return null;
}

/** The signed-in caller, from the session cookie. Throws 401 when there is none. */
export async function sessionCaller(request, env) {
  const value = cookieValue(request);
  const dot = value ? value.indexOf(".") : -1;
  if (dot < 1) throw new HttpError(401, "sign in first");
  const tenant = value.slice(0, dot);
  let db;
  try { db = dbFor(env, tenant); } catch { throw new HttpError(401, "sign in first"); }
  const row = await db.first(
    "SELECT email FROM sessions WHERE tenant_id = ?1 AND token_hash = ?2 AND revoked_at IS NULL AND expires_at > datetime('now')",
    await hashToken(value.slice(dot + 1)));
  if (!row) throw new HttpError(401, "sign in first");
  const who = await member(db, row.email);
  if (!who || who.role === "assistant") throw new HttpError(401, "sign in first");
  return { tenant, actor: who.email, role: who.role, session: value.slice(dot + 1) };
}

export async function signOut(env, who) {
  const db = dbFor(env, who.tenant);
  const close = await record(db, who.actor, "signout");
  await db.run("UPDATE sessions SET revoked_at = datetime('now') WHERE tenant_id = ?1 AND token_hash = ?2", await hashToken(who.session));
  await close("done");
}

export const sessionCookie = (value, maxAge) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

/** Owner only: list members, or add or change one. */
export async function listMembers(db) {
  return db.all("SELECT email, name, role, created_at FROM members WHERE tenant_id = ?1 AND removed_at IS NULL ORDER BY email");
}
export async function putMember(db, actor, input) {
  const email = cleanEmail(input && input.email);
  if (!ROLES.includes(input.role)) throw new HttpError(400, `role is one of ${ROLES.join(", ")}`);
  const name = typeof input.name === "string" ? input.name.slice(0, 120) : null;
  const close = await record(db, email, "member");
  await db.run(
    "INSERT INTO members (tenant_id, email, name, role) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (tenant_id, email) DO UPDATE SET name = excluded.name, role = excluded.role, removed_at = NULL",
    email, name, input.role);
  await close("done", `by ${actor}`);
  return member(db, email);
}

/** Resend, when RESEND_API_KEY and MAIL_FROM are set. */
export function resendMailer(env) {
  return async ({ to, subject, text }) => {
    if (!env.RESEND_API_KEY || !env.MAIL_FROM) throw new Error("mail is not configured");
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, text }),
    });
    if (!r.ok) throw new Error(`resend ${r.status}`);
  };
}

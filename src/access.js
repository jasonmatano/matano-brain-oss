// Sign-in through Cloudflare Access (P36).
//
// Access sits in front of the site and does the login (Google, for the
// addresses its policy allows). Every request it lets through carries a
// signed token: the Cf-Access-Jwt-Assertion header, and the CF_Authorization
// cookie the browser keeps. This Worker does not take that on trust. It checks
// the token itself, on every request:
//   the RS256 signature against the team's published keys;
//   iss is the team domain, aud includes ACCESS_AUD, it has not expired;
//   the email in it is a current member of ACCESS_TENANT (and not an assistant).
// So the board stays closed even on a path Access lets through without a login
// (the assistants' paths), and even if Access were switched off by mistake.
//
// Configured by three plain variables, none of them secret:
//   ACCESS_TEAM_DOMAIN  e.g. "example.cloudflareaccess.com"
//   ACCESS_AUD          the Access application's audience tag, or several separated by commas
//   ACCESS_TENANT       the workspace this site serves
// When all three are set, the emailed sign-in link is switched off.
import { dbFor } from "./db.js";
import { HttpError } from "./cards.js";
import { firstRun } from "./firstrun.js";

export const ACCESS_COOKIE = "CF_Authorization";
const KEYS_SECONDS = 3600;
const TEAM = /^[a-z0-9][a-z0-9-]{0,62}\.cloudflareaccess\.com$/;

export const accessReady = (env) => Boolean(env && env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD && env.ACCESS_TENANT && TEAM.test(env.ACCESS_TEAM_DOMAIN));
export const accessLogout = (env) => `https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/logout`;

const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const jsonOf = (s) => JSON.parse(new TextDecoder().decode(unb64u(s)));

const keyCache = new Map();
async function teamKeys(team, fetcher) {
  const hit = keyCache.get(team);
  if (hit && hit.until > Date.now()) return hit.keys;
  const r = await fetcher(`https://${team}/cdn-cgi/access/certs`);
  if (!r.ok) throw new HttpError(503, "the sign-in keys could not be read");
  const keys = ((await r.json()).keys || []).filter((k) => k.kty === "RSA" && k.kid);
  keyCache.set(team, { keys, until: Date.now() + KEYS_SECONDS * 1000 });
  return keys;
}
/** Tests only: forget the cached keys. */
export const forgetAccessKeys = () => keyCache.clear();

function tokenOf(request) {
  const h = request.headers.get("cf-access-jwt-assertion");
  if (h) return h;
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === ACCESS_COOKIE) return v.join("=");
  }
  return null;
}

/** The email an Access token proves, or null when there is no token or it does not check out. */
export async function accessEmail(request, env, fetcher = fetch) {
  if (!accessReady(env)) return null;
  const jwt = tokenOf(request);
  if (!jwt || jwt.length > 8000) return null;
  const parts = jwt.split(".");
  if (parts.length !== 3) return null;
  let head, claims;
  try { head = jsonOf(parts[0]); claims = jsonOf(parts[1]); } catch { return null; }
  if (head.alg !== "RS256" || !head.kid) return null;
  const jwk = (await teamKeys(env.ACCESS_TEAM_DOMAIN, fetcher)).find((k) => k.kid === head.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, unb64u(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) return null;
  const now = Math.floor(Date.now() / 1000);
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const ours = String(env.ACCESS_AUD).split(",").map((s) => s.trim()).filter(Boolean);
  if (claims.iss !== `https://${env.ACCESS_TEAM_DOMAIN}` || !aud.some((a) => ours.includes(a))) return null;
  if (typeof claims.exp !== "number" || claims.exp <= now || (typeof claims.nbf === "number" && claims.nbf > now + 60)) return null;
  return typeof claims.email === "string" ? claims.email.trim().toLowerCase() : null;
}

/** The person Access let in, as a caller. Throws 401 when there is none or they are not a member. */
export async function accessCaller(request, env, fetcher = fetch) {
  const email = await accessEmail(request, env, fetcher);
  if (!email) throw new HttpError(401, "sign in first");
  const db = dbFor(env, env.ACCESS_TENANT);
  const read = () => db.first("SELECT email, role FROM members WHERE tenant_id = ?1 AND email = ?2 AND removed_at IS NULL", email);
  let who = await read();
  if (!who && (await firstRun(env, db, email))) who = await read();
  if (!who || who.role === "assistant") throw new HttpError(403, `${email} is not a member of this board`);
  return { tenant: env.ACCESS_TENANT, actor: who.email, role: who.role, access: true };
}

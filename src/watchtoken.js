// A watcher's token, made on the machine that uses it.
//
// scripts/watcher-token.mjs makes the secret, keeps it in a file only its user can read, and prints a link that holds
// the secret's SHA-256 and nothing else. An owner opens the link and allows it here. So the token is never shown, sent
// or pasted: the Brain gets only the fingerprint it would have stored anyway, and that cannot be turned back into it.
//
// The token has the scope "wake": it reaches GET /api/wake (names of agents, card ids and times) and nothing else.
import { HttpError } from "./cards.js";
import { putMember, newToken } from "./auth.js";
import { recordToken, tokenByHash } from "./tokens.js";

const HASH = /^[0-9a-f]{64}$/;
const MACHINE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$/;

/** The member every watcher acts as. No mail reaches .invalid, so nobody can sign in as it. */
export const watcherEmail = (tenant) => `watcher@${tenant}.invalid`;
/** What the machine and the page both show, so the owner can see they are the same request. */
export const checkCode = (hash) => `${hash.slice(0, 4)} ${hash.slice(4, 8)}`;

export function readWatcherRequest(params) {
  const hash = params.get("hash") || "", machine = params.get("machine") || "";
  if (!HASH.test(hash) || !MACHINE.test(machine)) throw new HttpError(400, "That link is not complete. Run scripts/watcher-token.mjs again and open the link it prints.");
  return { hash, machine };
}

/** The owner allowed it. Allowing the same link twice changes nothing; a revoked token is never brought back. */
export async function allowWatcher(db, who, { hash, machine }) {
  if (who.role !== "owner") throw new HttpError(403, "only an owner can allow a watcher");
  const had = await tokenByHash(db, hash);
  if (had && had.revoked_at) throw new HttpError(409, "That token was revoked. Run scripts/watcher-token.mjs --new on the machine and open the link it prints.");
  if (had) return { id: had.id, already: true };
  const email = watcherEmail(db.tenantId);
  await putMember(db, who.actor, { email, name: "Watcher", role: "assistant" });
  const id = newToken().slice(0, 10);
  await recordToken(db, who.actor, { id, hash, email, label: `Watcher on ${machine}`, scope: "wake" });
  return { id, already: false };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shell = (title, inner) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#F5F7FA;color:#0B2545;margin:0}main{max-width:440px;margin:12vh auto;background:#fff;padding:24px;border-radius:12px}h1{font-size:22px;margin-top:0}button{font:inherit;min-height:44px;padding:8px 18px;border-radius:6px;border:1px solid #0B2545;background:#0B2545;color:#fff;cursor:pointer}button.no{background:#fff;color:#0B2545}code{font-size:18px}</style></head>
<body><main><h1>${esc(title)}</h1>${inner}</main></body></html>`;

/** The page the link opens. Every value is escaped; it carries no script. */
export const watcherPage = (who, req, query) => shell(`Allow the watcher on ${req.machine}?`,
  `<p>It wakes the assistant sessions on that machine when the board <strong>${esc(who.tenant)}</strong> has something new for them.</p>
<p>It can only ask which assistants have something new. It cannot read or change cards.</p>
<p>Check code: <code>${esc(checkCode(req.hash))}</code>. It must match the one printed on the machine.</p>
<form method="post" action="/watcher/allow?${esc(query)}"><button name="decision" value="allow">Allow</button> <button class="no" name="decision" value="deny">Do not allow</button></form>`);
export const watcherDone = (title, text) => shell(title, `<p>${esc(text)}</p><p><a href="/">Open the board</a></p>`);

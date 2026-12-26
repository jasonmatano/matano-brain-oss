// Backups (P72): either Claude account can carry on any job.
//
// Every card is held by one session on one machine. When that session goes quiet (its window closed, the machine
// went to sleep, the account hit a limit), its cards used to wait for it, however long. Now a Claude session that
// has not checked in for BACKUP_SILENT_MINUTES, holding a card with work to do and nothing to wait on, has that
// card handed to a live session that can do the same work: one with the card's role, or with the owner's roles,
// on either account. A card with no such match goes to a live coordinator. A person can also hand a card over at
// once, from the card page. The card keeps its whole log, so the session that takes it reads where things stand
// and carries on; the old owner is told on the card, for when it comes back.
import { HttpError, WITH_ACTIVITY, shapeCard, getCard, updateCard, addNote, requireActor } from "./cards.js";
import { wakeList } from "./work.js";

export const BACKUP_SILENT_MINUTES = 30;
/** A backup has checked in this recently, so it is there to take the card. */
const LIVE_MINUTES = 60;
const BRAIN = { name: "Brain", kind: "assistant" };
const TOOK = "You hold this card now";
const NOBODY = "No live session can take this card";

const stamp = (minutes, now = Date.now()) => new Date(now - minutes * 60000).toISOString().slice(0, 19).replace("T", " ");
const rolesOf = (a) => { try { return JSON.parse(a.roles_json || "[]").map((r) => String(r).toLowerCase()); } catch { return []; } };
const isCoordinator = (a) => rolesOf(a).some((r) => /coordinat/.test(r));

/**
 * Who can take this card from its owner, best first: live sessions with the card's role, then with one of the
 * owner's roles, then live coordinators. Claude sessions come first; with claudeOnly, only they count.
 */
export async function backupsFor(db, card, { claudeOnly = true, now = Date.now() } = {}) {
  const agents = await db.all("SELECT name, provider, roles_json, last_seen_at FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL");
  const owner = agents.find((a) => a.name === card.owner);
  // A session that handed this card on is not handed it back (P215): it gave the card away because it could not do
  // it. Only a handover the Brain made itself does not count. A person can still give it the card by name.
  const gave = new Set();
  if (card.id) {
    const moves = await db.all("SELECT changes_json FROM events WHERE tenant_id = ?1 AND card_id = ?2 AND kind = 'update' AND state = 'done' AND actor <> ?3", card.id, BRAIN.name);
    for (const m of moves) { try { const o = JSON.parse(m.changes_json || "{}").owner; if (Array.isArray(o) && o[0]) gave.add(o[0]); } catch { /* not a handover */ } }
  }
  const live = agents.filter((a) => a.name !== card.owner && !gave.has(a.name) && a.last_seen_at && a.last_seen_at >= stamp(LIVE_MINUTES, now) && (!claudeOnly || a.provider === "claude"));
  const order = (list) => list.sort((x, y) => (x.provider === "claude" ? 0 : 1) - (y.provider === "claude" ? 0 : 1) || (x.last_seen_at < y.last_seen_at ? 1 : -1));
  const want = card.role ? String(card.role).toLowerCase() : null, theirs = owner ? rolesOf(owner) : [];
  const byCard = want ? order(live.filter((a) => rolesOf(a).includes(want))) : [];
  const byOwner = order(live.filter((a) => !byCard.includes(a) && rolesOf(a).some((r) => theirs.includes(r))));
  const found = [...byCard, ...byOwner];
  return (found.length ? found : order(live.filter(isCoordinator))).map((a) => a.name);
}

// How long an agent was quiet, in the unit a person reads at a glance (P149): "17 hours", not "1065 minutes".
export function quietFor(mins) {
  if (mins < 120) return mins + " minutes";
  if (mins < 48 * 60) return Math.floor(mins / 60) + " hours";
  return Math.floor(mins / 1440) + " days";
}
async function handOver(db, card, to, why, by) {
  const from = card.owner;
  const action = `Handed over from ${from} ${why}. Read the whole card, then continue: ${card.action || "(no next step was written; work it out from the log)"}`.slice(0, 2000);
  await updateCard(db, BRAIN, card.id, card.version, { owner: to, lane: "queued", action });
  await addNote(db, BRAIN, card.id, `${TOOK}: ${from} ${by}. Read the whole log, its links and its pull requests, and recall what the workspace knows about it. Then claim it (lane progress), write "Picking up from ${from}" with your plan, and carry on from its next step.`, { to });
  await addNote(db, BRAIN, card.id, `${to} holds this card now (${by.replace(/^went quiet \((.*)\)$/, "you went quiet: $1")}). Leave it to ${to} unless they hand it back. If you were part way through a change, write on this card exactly what you had done.`, { to: from });
  return { card_id: card.id, from, to };
}

/** A person hands a card to the best live backup, now. */
export async function handToBackup(db, actor, id, { now = Date.now() } = {}) {
  const who = requireActor(actor);
  if (who.kind !== "person") throw new HttpError(403, "only a person hands a card to a backup; a session takes one through failover");
  const card = await getCard(db, id);
  if (!card.owner) throw new HttpError(409, "this card has no owner to take it from; give it an owner instead");
  const [to] = await backupsFor(db, card, { claudeOnly: false, now });
  if (!to) throw new HttpError(409, `no live session has this card's role or ${card.owner}'s roles, and no coordinator is live; give it an owner by name instead`);
  return handOver(db, card, to, `by ${who.name}`, `was taken off it by ${who.name}`);
}

/**
 * Hand over the cards of Claude sessions that went quiet. A card moves when its owner and the card itself have both
 * been silent for BACKUP_SILENT_MINUTES, it is in Working, Ready or waiting on a release with nothing named to wait on,
 * and no ask on it waits for a person.
 */
export async function failOver(db, now = Date.now(), wake = null) {
  const cutoff = stamp(BACKUP_SILENT_MINUTES, now);
  const quiet = await db.all("SELECT name, last_seen_at FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL AND provider = 'claude' AND (last_seen_at IS NULL OR last_seen_at < ?2)", cutoff);
  if (!quiet.length) return [];
  // Silence alone is not offline: a session checks in only when the watcher has something for it (P73). It counts as
  // gone only when something has waited for it for BACKUP_SILENT_MINUTES (a line, an assigned card) with no answer.
  wake = wake || await wakeList(db);
  const unanswered = new Set(wake.agents.filter((a) => a.items.some((i) => i.at < cutoff || i.kind === "unclaimed" || i.kind === "unsorted")).map((a) => a.agent));
  const candidates = quiet.filter((a) => unanswered.has(a.name));
  if (!candidates.length) return [];
  // Writing on any card is being at work (P190, card 6e5d326f): a session that wrote in the last
  // BACKUP_SILENT_MINUTES keeps its cards, whenever it last checked in. The newest lines are read by id, which needs
  // no index on the time and covers far more than half an hour of writing. The + keeps SQLite on the id order instead of
  // the card index, so it reads 500 rows, not the whole log.
  const writing = new Set((await db.all("SELECT agent, at FROM card_log WHERE +tenant_id = ?1 ORDER BY id DESC LIMIT 500"))
    .filter((r) => r.agent && r.at >= cutoff).map((r) => r.agent));
  const silent = new Map(candidates.filter((a) => !writing.has(a.name)).map((a) => [a.name, a.last_seen_at]));
  if (!silent.size) return [];
  const asked = new Set((await db.all("SELECT DISTINCT card_id FROM asks WHERE tenant_id = ?1 AND state = 'open'")).map((r) => r.card_id));
  const cards = (await db.all(`${WITH_ACTIVITY} WHERE tenant_id = ?1 AND lane IN ('progress', 'queued', 'staging') AND owner IS NOT NULL`)).map(shapeCard)
    .filter((c) => silent.has(c.owner) && !asked.has(c.id) && !c.waiting && (c.last_activity_at || c.updated_at) < cutoff);
  const moved = [];
  for (const c of cards) {
    const card = await getCard(db, c.id);
    const recent = (text, minutes) => card.log.some((l) => l.actor === BRAIN.name && l.text.startsWith(text) && l.at >= stamp(minutes, now));
    if (recent(TOOK, LIVE_MINUTES)) continue;
    const [to] = await backupsFor(db, card, { now });
    const seen = silent.get(c.owner), mins = seen ? Math.floor((now - Date.parse(seen.replace(" ", "T") + "Z")) / 60000) : null;
    const gone = mins === null ? "never checked in" : `no check-in for ${quietFor(mins)}`;
    if (!to) {
      if (!recent(NOBODY, 24 * 60)) await addNote(db, BRAIN, c.id, `${NOBODY}: ${c.owner} has ${gone.replace(/^no/, "had no")}, and no live Claude session has its role. It waits for ${c.owner}, or for a person to give it an owner.`);
      continue;
    }
    moved.push(await handOver(db, card, to, `(${gone})`, `went quiet (${gone})`));
  }
  return moved;
}

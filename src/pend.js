// Pending (card dc0f3ebb): a person puts a card aside until a time, and it comes back by itself.
//
// The owner, 19 Nov 2026: "add a section for me to hit pending and set a time for where it's pending until, and then it
// comes back automatically ... only pend things or wait if I say to do so ... I should be able to check the things
// that are pending." So only a person pends, and the Brain for an ask that says it is for later (snoozeScheduled). The card sits in the Pending lane, out of every agent's way (no
// failover, no nudges, its asks off the queue), and at its time it goes back to the lane it left, with a line on the
// card for its owner. The watcher's poll of /api/wake is the clock (src/index.js), as for the other sweeps.
import { HttpError, getCard, requireActor, openEvent, closeEvent, addNote, bySchedule } from "./cards.js";

/** The furthest a card can be pended. */
export const PEND_MAX_DAYS = 365;
const BRAIN = { name: "Brain", kind: "assistant" };
/** At most this many cards come back on one poll, well under the log's lines a minute; the next poll takes the rest. */
const RETURN_PER_POLL = 10;
const LANE_NAME = { inbox: "Inbox", needs: "Needs you", progress: "Working", staging: "Ready for release", queued: "Ready", parked: "Parked" };
const stamp = (t) => new Date(t).toISOString().slice(0, 19).replace("T", " ");

/** A time to pend until: an ISO time with its zone, in the future and at most PEND_MAX_DAYS out. Answered as UTC "YYYY-MM-DD HH:MM:SS". */
export function cleanUntil(until, now = Date.now()) {
  if (typeof until !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(until)) {
    throw new HttpError(400, "until is a time with its zone, such as 2026-11-20T14:00:00Z");
  }
  const t = Date.parse(until);
  if (!Number.isFinite(t)) throw new HttpError(400, "until is not a real time");
  if (t <= now) throw new HttpError(400, "until is in the past; pick a later time");
  if (t > now + PEND_MAX_DAYS * 86400000) throw new HttpError(400, `until is more than ${PEND_MAX_DAYS} days out`);
  return stamp(t);
}

/** A person pends a card until a time. A card already pending gets the new time and keeps the lane it came from. */
export async function pendCard(db, actor, id, ifVersion, until, { now = Date.now() } = {}) {
  const who = requireActor(actor);
  if (who.kind !== "person") throw new HttpError(403, "only a person pends a card");
  if (!Number.isInteger(ifVersion)) throw new HttpError(400, "if_version is the version you read");
  const at = cleanUntil(until, now);
  const card = await getCard(db, id);
  if (card.lane === "done") throw new HttpError(400, "this card is done; there is nothing to pend");
  const from = card.lane === "pending" ? card.pend_from : card.lane;
  const ev = await openEvent(db, { cardId: card.id, actor: who, kind: "update", changes: {
    ...(card.lane === "pending" ? {} : { lane: [card.lane, "pending"] }), pend_until: [card.pend_until || null, at],
  } });
  const r = await db.run("UPDATE cards SET lane = 'pending', pend_from = ?5, pend_until = ?6, pend_by = ?2, version = version + 1,"
    + " updated_at = datetime('now'), updated_by = ?2, updated_by_kind = 'person' WHERE tenant_id = ?1 AND id = ?3 AND version = ?4",
  who.name, card.id, ifVersion, from, at);
  if (!r.meta || r.meta.changes !== 1) {
    await closeEvent(db, ev, "refused", "stale version");
    throw new HttpError(409, "the card changed since you read it", { current: await getCard(db, card.id) });
  }
  await closeEvent(db, ev, "done");
  await forgetSchedule(db, card.id);
  await addNote(db, who, card.id, `Pended until ${at} UTC by ${who.name}. It comes back to ${LANE_NAME[from] || from} by itself then.`, { repeat: true });
  return getCard(db, card.id);
}

/** The person has said when: what their asks were scheduled for no longer keeps them off the queue. */
const forgetSchedule = (db, cardId) => db.run("UPDATE asks SET not_before = NULL, browser_until = NULL WHERE tenant_id = ?1 AND card_id = ?2 AND state = 'open' AND (not_before IS NOT NULL OR browser_until IS NOT NULL)", cardId);

/**
 * The owner, 26 Dec 2026 (card d0c637c1): "When there's a scheduled time, this should automatically be snoozed by the
 * brain to not show it until the time is due." Called whenever a card's asks change. When every open ask on it is for
 * later, the card is snoozed until the first of them, and comes back like any other. An ask that can be done now
 * keeps the card where it is; the later ones stay off the queue by themselves (src/asks.js, listAsks).
 * Answers the time, or null when the card is not snoozed by it.
 */
export async function snoozeScheduled(db, cardId, now = Date.now()) {
  const card = await getCard(db, cardId);
  if (card.lane !== "needs" && !bySchedule(card)) return null;
  const open = await db.first("SELECT COUNT(*) AS n, SUM(CASE WHEN MAX(COALESCE(not_before, ''), COALESCE(browser_until, '')) > ?3 THEN 0 ELSE 1 END) AS due, MIN(MAX(COALESCE(not_before, ''), COALESCE(browser_until, ''))) AS at FROM asks WHERE tenant_id = ?1 AND card_id = ?2 AND state = 'open'", card.id, stamp(now));
  if (!open.n || open.due || card.pend_until === open.at) return open.n && !open.due ? open.at : null;
  const ev = await openEvent(db, { cardId: card.id, actor: BRAIN, kind: "update", changes: { ...(card.lane === "pending" ? {} : { lane: [card.lane, "pending"] }), pend_until: [card.pend_until || null, open.at] } });
  const r = await db.run("UPDATE cards SET lane = 'pending', pend_from = 'needs', pend_until = ?5, pend_by = ?2, version = version + 1,"
    + " updated_at = datetime('now'), updated_by = ?2, updated_by_kind = 'assistant' WHERE tenant_id = ?1 AND id = ?3 AND version = ?4", BRAIN.name, card.id, card.version, open.at);
  if (!r.meta || r.meta.changes !== 1) { await closeEvent(db, ev, "refused", "stale version"); return null; }
  await closeEvent(db, ev, "done");
  return open.at;
}

/**
 * Where a card goes when it comes back: the lane it left, unless that lane no longer fits. Needs you with no open
 * ask left goes to its owner in Working (or Ready with nobody on it), and Working with no owner or next step goes to Ready.
 */
async function backTo(db, card) {
  const from = card.pend_from || "queued";
  if (from === "needs") {
    const open = await db.first("SELECT COUNT(*) AS n FROM asks WHERE tenant_id = ?1 AND card_id = ?2 AND state = 'open'", card.id);
    if (open && open.n) return "needs";
    return card.owner && card.action ? "progress" : "queued";
  }
  if (from === "progress" && !(card.owner && card.action)) return "queued";
  return from;
}

/** Take a card out of Pending. `why` is said on the card. Null when somebody moved it first. */
async function bringBack(db, who, card, why) {
  const to = await backTo(db, card);
  const ev = await openEvent(db, { cardId: card.id, actor: who, kind: "update", changes: { lane: ["pending", to], pend_until: [card.pend_until, null] } });
  const r = await db.run("UPDATE cards SET lane = ?5, pend_until = NULL, pend_from = NULL, pend_by = NULL, version = version + 1,"
    + " updated_at = datetime('now'), updated_by = ?2, updated_by_kind = ?6 WHERE tenant_id = ?1 AND id = ?3 AND version = ?4 AND lane = 'pending'",
  who.name, card.id, card.version, to, who.kind);
  if (!r.meta || r.meta.changes !== 1) { await closeEvent(db, ev, "refused", "moved already"); return null; }
  await closeEvent(db, ev, "done");
  // The owner hears it as a line addressed to it, which reaches its inbox and the watcher. A name that is not a
  // registered agent (a person, or nobody) gets the line on the card only.
  const agent = card.owner ? await db.first("SELECT name FROM agents WHERE tenant_id = ?1 AND name = ?2 AND (removed_at IS NULL OR dormant_at IS NOT NULL)", card.owner) : null;
  const next = to === "needs" ? "Its asks are back in the person's queue." : "Carry on from its next step.";
  await addNote(db, BRAIN, card.id, `Back from Pending: ${why}. It is in ${LANE_NAME[to] || to} again. ${next}`, agent ? { to: agent.name } : {});
  return { card_id: card.id, lane: to };
}

/** A person brings a pending card back now. */
export async function bringBackNow(db, actor, id) {
  const who = requireActor(actor);
  if (who.kind !== "person") throw new HttpError(403, "only a person brings a pending card back early; it comes back by itself at its time");
  const card = await getCard(db, id);
  if (card.lane !== "pending") throw new HttpError(409, "this card is not pending");
  await forgetSchedule(db, card.id);
  const done = await bringBack(db, who, card, `${who.name} brought it back early (it was pended until ${card.pend_until} UTC by ${card.pend_by || "a person"})`);
  if (!done) throw new HttpError(409, "the card changed since you read it", { current: await getCard(db, card.id) });
  return getCard(db, card.id);
}

/** Every pending card whose time has come goes back. Run on the watcher's poll; two polls at once move each card once. */
export async function returnDue(db, now = Date.now()) {
  const due = await db.all(`SELECT id FROM cards WHERE tenant_id = ?1 AND lane = 'pending' AND pend_until <= ?2 ORDER BY pend_until LIMIT ${RETURN_PER_POLL}`, stamp(now));
  const back = [];
  for (const { id } of due) {
    const card = await getCard(db, id);
    const done = await bringBack(db, BRAIN, card, bySchedule(card) ? `what it asks of the person was for ${card.pend_until} UTC, and that time has come` : `${card.pend_by || "a person"} pended it until ${card.pend_until} UTC, and that time has come`);
    if (done) back.push(done);
  }
  return back;
}

/** Every pending card, soonest back first. */
export async function listPending(db) {
  const rows = await db.all("SELECT id, title, owner, priority, area, pend_until, pend_from, pend_by, version FROM cards WHERE tenant_id = ?1 AND lane = 'pending' ORDER BY pend_until, id");
  return rows.map((r) => ({ ...r, priority: r.priority || "normal" }));
}

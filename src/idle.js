// Nothing idle (card dc0f3ebb, item 4). The owner, 19 Nov 2026: "The job of the brain is to get things done as fast as
// possible, not parking things or waiting or have things stuck in ready for release for hours or days."
//
// Run on the watcher's poll (src/index.js), every five minutes:
// - A card in Working, Ready for release or Ready whose owner has written nothing on it for IDLE_HOURS gets one line
//   addressed to the owner with its next step. The line reaches the owner's inbox, so the watcher nudges the session,
//   and a parked session is started again (scripts/brain-watch.mjs counts it as news).
// - IDLE_HOURS after that line, still with nothing from the owner, the card goes to the lead (leadOf).
// - One such line a day on a card. The usage review (25 Dec 2026) found 316 of them on 98 cards for 7 reassignments.
//   An owner already told in the last day is not told again: at twice IDLE_HOURS of silence the lead takes the card.
// - A card owned by an agent the watcher cannot reach (Codex and the other apps a person relays to) is flagged to the
//   lead after FLAG_HOURS instead, since nudging or reassigning it does nothing until the person relays a prompt.
// - A card in Ready for release for FLAG_HOURS is flagged to the lead once.
// Pending, Parked, Backlog and Needs you are never touched, nor a card waiting on a card that is moving.
import { WITH_ACTIVITY, shapeCard, getCard, updateCard, addNote } from "./cards.js";
import { openCards, waitsOnOpen, getSettings } from "./work.js";

export const IDLE_HOURS = 2;
export const FLAG_HOURS = 12;
const BRAIN = { name: "Brain", kind: "assistant" };
const NUDGE = "Idle:", TAKEN = "Reassigned for idling:", STALE = "Ready for release over", APP = "Idle on an app:";
const hoursSince = (at, now) => Math.floor((now - Date.parse(String(at).replace(" ", "T") + "Z")) / 3600000);

/** Who idle cards go to: the first registered agent in the workspace's leads list, else the Claude coordinator seen last. */
export async function leadOf(db) {
  const agents = await db.all("SELECT name, provider, last_seen_at, roles_json FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL ORDER BY last_seen_at DESC");
  const named = (await getSettings(db)).leads.find((n) => agents.some((a) => a.name === n));
  if (named) return named;
  const coord = agents.find((a) => a.provider === "claude" && /coordinat/i.test(a.roles_json || ""));
  return coord ? coord.name : null;
}

// When the owner last wrote on the card (a line or a change that names it, or any assistant write that names no
// agent), or was given it. The Brain's own lines and other agents' writes do not count.
const OWNER_SINCE = `SELECT c.id,
  (SELECT MAX(l.at) FROM card_log l WHERE l.tenant_id = ?1 AND l.card_id = c.id AND l.actor_kind = 'assistant' AND l.actor <> 'Brain' AND (l.agent IS NULL OR l.agent = c.owner)) AS wrote,
  (SELECT MAX(e.at) FROM events e WHERE e.tenant_id = ?1 AND e.card_id = c.id AND e.state = 'done' AND ((e.actor_kind = 'assistant' AND e.actor <> 'Brain' AND (e.agent IS NULL OR e.agent = c.owner))
    OR json_extract(e.changes_json, '$.owner[1]') = c.owner OR (e.kind = 'create' AND json_extract(e.changes_json, '$.owner') = c.owner))) AS moved,
  (SELECT MAX(s.at) FROM events s WHERE s.tenant_id = ?1 AND s.card_id = c.id AND s.state = 'done' AND (json_extract(s.changes_json, '$.lane[1]') = 'staging'
    OR (s.kind = 'create' AND json_extract(s.changes_json, '$.lane') = 'staging'))) AS staged
  FROM cards c WHERE c.tenant_id = ?1 AND c.lane IN ('progress', 'staging', 'queued') AND c.owner IS NOT NULL`;

/** For the board's counts: each idle card's id and how many hours its owner has written nothing, by the sweep's rules. */
export async function idleCards(db, now = Date.now()) {
  const agents = new Set((await db.all("SELECT name FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL")).map((a) => a.name));
  const asked = new Set((await db.all("SELECT DISTINCT card_id FROM asks WHERE tenant_id = ?1 AND state = 'open'")).map((r) => r.card_id));
  const open = await openCards(db);
  const since = new Map((await db.all(OWNER_SINCE)).map((r) => [r.id, r]));
  const out = new Map();
  for (const c of (await db.all("SELECT id, owner, waiting, created_at FROM cards WHERE tenant_id = ?1 AND lane IN ('progress', 'staging', 'queued') AND owner IS NOT NULL"))) {
    // A card that moved into these lanes between the two reads has no times yet (P194): next pass.
    if (!agents.has(c.owner) || waitsOnOpen(c, open) || !since.has(c.id)) continue;
    const s = since.get(c.id);
    const hours = hoursSince([s.wrote, s.moved, c.created_at].filter(Boolean).reduce((m, x) => (x > m ? x : m), ""), now);
    if (hours >= IDLE_HOURS) out.set(c.id, hours);
  }
  return out;
}

// P195 (card 4b6555ab): every board read worked the counts out again, scanning each open card's events, and D1 was
// overloaded on 7 Dec. They change by the hour, so a workspace's are kept for IDLE_CACHE_MS in this Worker.
export const IDLE_CACHE_MS = 2 * 60000;
export async function idleCardsCached(db, now = Date.now()) {
  const kept = db.kept.get("idle");
  if (kept && now - kept.at < IDLE_CACHE_MS && now >= kept.at) return kept.cards;
  const cards = await idleCards(db, now);
  db.kept.set("idle", { at: now, cards });
  return cards;
}

/** One pass. Answers what it did, for tests and logs. */
export async function sweepIdle(db, now = Date.now()) {
  const done = [];
  const lead = await leadOf(db);
  const agents = new Map((await db.all("SELECT name, provider FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL")).map((a) => [a.name, a.provider]));
  const asked = new Set((await db.all("SELECT DISTINCT card_id FROM asks WHERE tenant_id = ?1 AND state = 'open'")).map((r) => r.card_id));
  const open = await openCards(db);
  const since = new Map((await db.all(OWNER_SINCE)).map((r) => [r.id, r]));
  const cards = (await db.all(`${WITH_ACTIVITY} WHERE tenant_id = ?1 AND lane IN ('progress', 'staging', 'queued') AND owner IS NOT NULL`)).map(shapeCard);
  for (const c of cards) {
    // P194 (card 3d04a298): a card that moved into these lanes between the read of owners' times and this card list
    // has no times in the first. Counted from the day it was made, card 8ff48209 was taken "for 88 hours" mid claim.
    if (!agents.has(c.owner) || !since.has(c.id)) continue;
    const s = since.get(c.id);
    const quiet = [s.wrote, s.moved, c.created_at].filter(Boolean).reduce((m, x) => (x > m ? x : m), "");
    const lines = async () => (await getCard(db, c.id)).log.filter((l) => l.actor === BRAIN.name);
    const sentSince = (log, prefix, at) => log.filter((l) => l.text.startsWith(prefix) && l.at > at);
    // Ready for release for FLAG_HOURS: the lead hears once per stay in the lane.
    const entered = s.staged || c.created_at;
    if (c.lane === "staging" && lead && hoursSince(entered, now) >= FLAG_HOURS && !sentSince(await lines(), STALE, entered).length) {
      await addNote(db, BRAIN, c.id, `${STALE} ${hoursSince(entered, now)} hours: ${c.owner} holds it and nothing has shipped it. Get the release asked for, or the one thing it waits on named and moving, today.`, { to: lead });
      done.push({ card_id: c.id, did: "flag_staging", to: lead });
    }
    // An open ask on a card out of Needs you means the person sent it back: it is the owner's turn, so it counts.
    if (waitsOnOpen(c, open)) continue;
    const idle = hoursSince(quiet, now);
    if (idle < IDLE_HOURS) continue;
    const log = await lines();
    // An app the watcher cannot reach: flag the lead once a stretch, after FLAG_HOURS.
    if (agents.get(c.owner) !== "claude") {
      if (lead && idle >= FLAG_HOURS && !sentSince(log, APP, quiet).length) {
        await addNote(db, BRAIN, c.id, `${APP} ${c.owner} has written nothing here for ${idle} hours (since ${quiet} UTC). It moves only when the person relays a prompt to it, so ask them with the exact prompt to paste, naming the app and this card.`, { to: lead });
        done.push({ card_id: c.id, did: "flag_app", to: lead });
      }
      continue;
    }
    const nudged = sentSince(log, NUDGE, quiet);
    const toldToday = sentSince(log, NUDGE, new Date(now - 86400000).toISOString().slice(0, 19).replace("T", " ")).length > 0;
    if (!nudged.length && toldToday && (!lead || lead === c.owner || idle < IDLE_HOURS * 2)) continue;
    if (!nudged.length && !toldToday) {
      await addNote(db, BRAIN, c.id, `${NUDGE} you have written nothing here for ${idle} hours. Your next step: ${String(c.action || "(none written; write one)").slice(0, 600)}\nDo it now and write where it stands, or hand it back (lane queued, clear owner).${lead && lead !== c.owner ? ` In ${IDLE_HOURS} more hours with nothing from you, it goes to ${lead}.` : ""}`, { to: c.owner });
      done.push({ card_id: c.id, did: "nudge", to: c.owner });
      continue;
    }
    if (!lead || lead === c.owner || (nudged.length && hoursSince(nudged[0].at, now) < IDLE_HOURS)) continue;
    const action = `${TAKEN} ${c.owner} wrote nothing for ${idle} hours. Read the card, then carry on, give it to a live owner, or ask the person. Its step was: ${c.action || "(none written)"}`.slice(0, 2000);
    try {
      // At the version this pass read: a change since then (the owner claiming it, writing its step) wins.
      await updateCard(db, BRAIN, c.id, c.version, { owner: lead, action, ...(c.lane === "progress" ? { lane: "queued" } : {}) });
    } catch (e) { if (e.status === 409) continue; throw e; }
    await addNote(db, BRAIN, c.id, `${TAKEN} ${c.owner} wrote nothing here for ${idle} hours${nudged.length ? ` and did not answer the idle line ${hoursSince(nudged[0].at, now)} hours ago` : ", after an idle line earlier today"}. You hold it now: carry it on, hand it to a live session, or ask the person.`, { to: lead });
    await addNote(db, BRAIN, c.id, `${lead} holds this card now: you wrote nothing on it for ${idle} hours. If you were part way through, write here exactly what you had done.`, { to: c.owner });
    done.push({ card_id: c.id, did: "reassign", from: c.owner, to: lead });
  }
  return done;
}

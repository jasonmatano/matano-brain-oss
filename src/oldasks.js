// Old asks leave the person's queue unless somebody still needs them (the usage review, 25 Dec 2026: two asks had
// waited 10 and 19 days, and nobody could say whether they still mattered).
//
// Run on the watcher's poll. An ask that has waited OLD_DAYS in the queue gets a daily line on its card to the agent
// that asked. renew_ask with a reason, or a corrected ask, starts the days again. With neither for EXPIRE_DAYS after
// the first line, the ask is withdrawn and the card goes back to its owner, so the work is never lost with it. A
// card the person snoozed or parked, or an ask they sent back, is not counted: it is not in their queue.
import { HttpError, addNote, openEvent, closeEvent, requireActor } from "./cards.js";
import { withdrawAsk } from "./asks.js";
import { leadOf } from "./idle.js";

export const OLD_DAYS = 3;
export const EXPIRE_DAYS = 2;
const BRAIN = { name: "Brain", kind: "assistant" };
const DAY = 86400000;
const ms = (at) => Date.parse(String(at).replace(" ", "T") + "Z");
const stamp = (t) => new Date(t).toISOString().slice(0, 19).replace("T", " ");
const mark = (id) => `Still needed? (ask ${id.slice(0, 8)})`;

/** One pass. Answers what it did, for tests and logs. */
export async function sweepOldAsks(db, now = Date.now()) {
  const old = (await db.all("SELECT id, card_id, text, agent, asked_at, MAX(asked_at, COALESCE(edited_at, ''), COALESCE(renewed_at, ''), COALESCE(not_before, '')) AS since,"
    + " (SELECT c.owner FROM cards c WHERE c.tenant_id = ?1 AND c.id = asks.card_id) AS owner FROM asks WHERE tenant_id = ?1 AND state = 'open'"
    + " AND MAX(asked_at, COALESCE(edited_at, ''), COALESCE(renewed_at, ''), COALESCE(not_before, '')) <= ?2 AND card_id IN (SELECT id FROM cards WHERE tenant_id = ?1 AND lane = 'needs')", stamp(now - OLD_DAYS * DAY)));
  if (!old.length) return [];
  const agents = new Map((await db.all("SELECT name, provider FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL")).map((a) => [a.name, a.provider]));
  // A line reaches only a session the watcher can wake. For any other the lead hears.
  const lead = await leadOf(db), hears = (n) => agents.get(n) === "claude";
  const done = [];
  for (const a of old) {
    const to = [a.agent, a.owner, lead].find((n) => n && hears(n)) || null;
    const told = await db.all("SELECT at FROM card_log WHERE tenant_id = ?1 AND card_id = ?2 AND actor = 'Brain' AND at > ?3 AND text LIKE ?4 ORDER BY id", a.card_id, a.since, mark(a.id) + "%");
    if (told.length && now - ms(told[0].at) >= EXPIRE_DAYS * DAY) {
      const quote = `"${a.text.slice(0, 160)}"`;
      await withdrawAsk(db, BRAIN, a.id, { reason: `it waited since ${a.asked_at.slice(0, 10)} and nobody said it was still needed.`, next: `The ask ${quote} expired. Ask again with ask_person if it still matters; otherwise carry on without it.` });
      if (to) await addNote(db, BRAIN, a.card_id, `Expired: ${quote} left the person's queue, because nobody renewed it. Ask again if it still matters, or carry on without it.`, { to });
      done.push({ ask_id: a.id, did: "expire", to });
    } else if (!told.length || now - ms(told[told.length - 1].at) >= DAY) {
      const days = Math.floor((now - ms(a.asked_at)) / DAY);
      await addNote(db, BRAIN, a.card_id, `${mark(a.id)} "${a.text.slice(0, 200)}" has waited ${days} days. Still needed: renew_ask with why, or correct it with ask_person and replaces. Not needed: withdraw_ask. With no word it leaves the person's queue ${EXPIRE_DAYS} days after the first of these lines.`, to ? { to } : {});
      done.push({ ask_id: a.id, did: "ask", to });
    }
  }
  return done;
}

/** An open ask is still needed: its days start again, and the reason goes on the card. */
export async function renewAsk(db, actor, id, why) {
  const who = requireActor(actor);
  const row = await db.first("SELECT id, card_id, text, state FROM asks WHERE tenant_id = ?1 AND id = ?2", String(id || ""));
  if (!row) throw new HttpError(404, "no such ask");
  if (row.state !== "open") throw new HttpError(409, `this was already ${row.state}`);
  if (typeof why !== "string" || why.trim().length < 12) throw new HttpError(400, "why: say what still waits on this ask (it is written on the card)");
  const ev = await openEvent(db, { cardId: row.card_id, actor: who, kind: "ask", changes: { renewed: row.text } });
  await db.run("UPDATE asks SET renewed_at = datetime('now') WHERE tenant_id = ?1 AND id = ?2 AND state = 'open'", row.id);
  await closeEvent(db, ev, "done");
  await addNote(db, actor, row.card_id, `Still needed (ask ${row.id.slice(0, 8)}): ${why.trim().slice(0, 600)}`);
  return { renewed: row.id, for_days: OLD_DAYS };
}

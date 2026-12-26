// Nothing waits on the person unless it is in their queue (P74).
//
// The Brain checks a card's wording when a session writes it, but a card that already sits in Ready, Working, Release
// or Parked past its review day can still say it waits on the person ("Sam: the paste-back block", "your separate
// decision", "wait for Sam's approval") with no ask behind it. The person never sees those. On 16 Nov five such
// cards were found by hand. So, on the watcher's poll, each one goes back to its owner, once a day, to put the
// question in the person's queue with ask_person or correct the wait. Asks left open on a finished card are
// withdrawn, so a closed card never leaves anything in the person's queue.
import { WITH_ACTIVITY, shapeCard, addNote, getCard, updateCard } from "./cards.js";
import { withdrawAsk, listAsks, splitAsks } from "./asks.js";
import { namesPerson, personNames, openCards, waitsOnOpen } from "./work.js";

const BRAIN = { name: "Brain", kind: "assistant" };
const SAID = "Waits on the person with nothing in their queue";
// "Your separate decision", "your call", "your approval": the card is addressed to the person without naming them.
const YOUR_SAY = /\byour\s+(?:\w+\s+)?(?:decision|call|approval|answer|go|review|sign[- ]off|say|ok|okay)\b/i;
const esc = (p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const stamp = (minutes, now) => new Date(now - minutes * 60000).toISOString().slice(0, 19).replace("T", " ");

const toldToday = async (db, id, dayAgo) => !!(await db.first("SELECT id FROM card_log WHERE tenant_id = ?1 AND card_id = ?2 AND actor = 'Brain' AND text LIKE ?3 AND at >= ?4", id, SAID + "%", dayAgo));

/** Whether the newest line a session (not a person, not the Brain) wrote on the card in the last day gives the person a step. */
async function nextInLog(db, id, people, said, dayAgo) {
  if (!people.length) return false;
  const last = await db.first("SELECT text, actor, actor_kind FROM card_log WHERE tenant_id = ?1 AND card_id = ?2 ORDER BY at DESC, id DESC LIMIT 1", id);
  if (!last || last.actor === BRAIN.name || last.actor_kind !== "assistant") return false;
  const recent = await db.first("SELECT id FROM card_log WHERE tenant_id = ?1 AND card_id = ?2 AND at >= ?3 LIMIT 1", id, dayAgo);
  if (!recent) return false;
  const who = "(?:" + people.map(esc).join("|") + ")";
  const step = new RegExp("\\b" + who + "'s\\s+(?:[\\w-]+\\s+){0,3}(?:step|turn|action|approval|answer|decision|go|sign[- ]off|setup)\\b"
    + "|\\b(?:for|from)\\s+" + who + "\\s+to\\s+\\w+"
    + "|\\b" + who + "\\s+(?:needs|has|must|should|will\\s+need)\\s+(?:to\\s+)?\\w+", "i");
  return step.test(String(last.text || "").replace(said, " "));
}

export async function sweepUnasked(db, now = Date.now()) {
  // Asks left open on a finished card.
  const stale = await db.all("SELECT id FROM asks WHERE tenant_id = ?1 AND state = 'open' AND card_id IN (SELECT id FROM cards WHERE tenant_id = ?1 AND lane = 'done')");
  for (const a of stale) await withdrawAsk(db, BRAIN, a.id, { quiet: true });

  // A card whose ask is in the person's queue is in Needs you (P103). Cards left in Working with an open ask, and a
  // sent-back ask that came back after 12 hours, otherwise made the board, the card page and every count disagree.
  let moved = 0;
  for (const id of new Set((await listAsks(db)).map((a) => a.card_id))) {
    const c = await getCard(db, id);
    if (["needs", "done", "pending"].includes(c.lane)) continue;
    try {
      const { away } = await splitAsks(db, c.id);
      await updateCard(db, BRAIN, c.id, c.version, { lane: "needs" });
      await addNote(db, BRAIN, c.id, `Moved to Needs you: an ask on this card is in the person's queue, so the card waits on them. It moves back to ${c.owner || "its owner"} when the last ask is answered.${away.length ? ` Still with ${c.owner || "its owner"}: ${away.length === 1 ? "an ask" : `${away.length} asks`} the person sent back.` : ""}`);
      moved++;
    } catch (e) { console.log("needs move refused for " + c.id + ": " + ((e && e.message) || e)); }
  }
  const asked = new Set((await db.all("SELECT DISTINCT card_id FROM asks WHERE tenant_id = ?1 AND state = 'open'")).map((r) => r.card_id));
  const open = await openCards(db), people = await personNames(db);
  const agents = new Set((await db.all("SELECT name FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL")).map((a) => a.name));
  const today = stamp(0, now).slice(0, 10), dayAgo = stamp(24 * 60, now);
  const cards = (await db.all(`${WITH_ACTIVITY} WHERE tenant_id = ?1 AND (lane IN ('queued', 'progress', 'staging') OR (lane = 'parked' AND review_on IS NOT NULL AND review_on <= ?2)) AND owner IS NOT NULL`, today)).map(shapeCard);
  const sent = [];
  for (const c of cards) {
    if (asked.has(c.id) || !agents.has(c.owner)) continue;
    const said0 = new RegExp("\\b(?:" + people.map(esc).join("|") + ")(?:'s)?\\s+(?:already\\s+|has\\s+|had\\s+)?(?:approved|said|ruled|chose|confirmed|answered|decided|picked|set|asked|sent|allowed)\\b[^.]*\\.?", "gi");
    // A step for the person written only in the newest log line (P90): "Sam's setup step comes next", "Sam needs to approve".
    if (await nextInLog(db, c.id, people, said0, dayAgo)) {
      if (await toldToday(db, c.id, dayAgo)) continue;
      await addNote(db, BRAIN, c.id, `${SAID}: the newest line in this card's log gives the person a step, but no ask is open, so they cannot see it. Put it in their queue now with ask_person (a decision with options and your recommendation, an action with exact steps, or an approval saying exactly what changes). A step for the person goes in an ask in the same turn you write it, never only in a log line.`, { to: c.owner });
      sent.push(c.id);
      continue;
    }
    if (waitsOnOpen(c, open)) continue;
    // What the person already did ("Sam already approved the release") is history, not a wait on them.
    const said = new RegExp("\\b(?:" + people.map(esc).join("|") + ")(?:'s)?\\s+(?:already\\s+|has\\s+|had\\s+)?(?:approved|said|ruled|chose|confirmed|answered|decided|picked|set|asked|sent|allowed)\\b[^.]*\\.?", "gi");
    // Nor is saying they are not needed ("Nothing needed from Sam until 1.0.9 is ready").
    const notNeeded = new RegExp("\\b(?:nothing|no\\s+\\w+)\\s+(?:is\\s+)?(?:needed\\s+|required\\s+)?(?:from|for|of)\\s+(?:" + people.map(esc).join("|") + ")\\b[^.]*\\.?", "gi");
    const strip = (t) => String(t || "").replace(said, " ").replace(notNeeded, " ");
    const now_ = { ...c, waiting: strip(c.waiting), action: strip(c.action) };
    if (!namesPerson(now_, people) && !YOUR_SAY.test(now_.waiting)) continue;
    if (await toldToday(db, c.id, dayAgo)) continue;
    await addNote(db, BRAIN, c.id, `${SAID}: this card says it waits on the person, but no ask is open, so they cannot see it. Put it in their queue now with ask_person (a decision with options and your recommendation, an action with exact steps, or an approval saying exactly what changes), or if it no longer waits on them, correct waiting and the next step.`, { to: c.owner });
    sent.push(c.id);
  }
  return { withdrawn: stale.length, sent, moved };
}

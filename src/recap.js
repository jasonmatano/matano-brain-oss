// Recap (P237, the owner 16 Dec 2026): "we should keep track of all the work that is done on the brain. and have a daily
// and weekly recap ability." Nothing in the Brain is ever deleted; this reads any past day or Monday to Sunday
// week back out of it. It returns what moved (finished, ready for release, started, filed), the questions answered,
// the notes and ideas written in that span, and the saved Work log or weekly recap when the Brain has written one.
import { HttpError } from "./cards.js";
import { dayIn, zoneOf } from "./zone.js";
import { dayBounds, weekBounds, weekOf, addDays, rangeItems } from "./worklog.js";
import { IDEA_AREA } from "./ideas.js";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function recap(db, { period = "week", date, now = Date.now() } = {}) {
  if (period !== "day" && period !== "week") throw new HttpError(400, "period is day or week");
  const zone = await zoneOf(db);
  const today = dayIn(zone, now);
  const asked = date || today;
  if (!DAY.test(asked) || Number.isNaN(Date.parse(asked + "T12:00:00Z"))) throw new HttpError(400, "date is YYYY-MM-DD");
  const start = period === "day" ? asked : weekOf(asked);
  const last = period === "day" ? start : addDays(start, 6);
  const [from, to] = period === "day" ? dayBounds(zone, start) : weekBounds(zone, start);
  const { best, asks } = await rangeItems(db, from, to);
  const saved = await db.first("SELECT text, created_at FROM notes WHERE tenant_id = ?1 AND kind = ?2 AND day = ?3", period === "day" ? "log" : "week", start);
  const notes = await db.all("SELECT id, day, kind, text, agent, created_at FROM notes WHERE tenant_id = ?1 AND kind IN ('personal', 'business') AND day >= ?2 AND day <= ?3 ORDER BY day, created_at", start, last);
  const ideas = await db.all("SELECT id, title, created_at FROM cards WHERE tenant_id = ?1 AND area = ?2 AND created_at >= ?3 AND created_at < ?4 ORDER BY created_at", IDEA_AREA, from, to);
  // The oldest event never changes once there is one; it is kept, as the Work log keeps it (P200).
  let first = db.kept.get("first event");
  if (!first) { first = await db.first("SELECT MIN(at) AS at FROM events WHERE tenant_id = ?1 AND card_id IS NOT NULL"); if (first && first.at) db.kept.set("first event", first); }
  const firstDay = first && first.at ? dayIn(zone, Date.parse(first.at.replace(" ", "T") + "Z")) : today;
  return {
    period, start, end: last, today,
    over: last < today,
    earliest: period === "day" ? firstDay : weekOf(firstDay),
    cards: [...best.values()].map((c) => ({ id: c.id, title: c.title, area: c.area, step: c.step })),
    decisions: asks.map((a) => ({ card_id: a.card_id, text: a.text, answer: a.answer })),
    notes, ideas: ideas.map((i) => ({ card_id: i.id, title: i.title, created_at: i.created_at })),
    saved: saved ? { text: saved.text, at: saved.created_at } : null,
  };
}

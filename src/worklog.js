// The daily Work log (P186, card fb41da13). The owner, 6 Dec: "an automatically built daily log so i can track and capture
// the work that i have done ... a solid overview of what was achieved through the day so i can search back and track
// progress." He chose the log plus an AI summary paragraph.
//
// Each day, in the workspace's time zone, gets one note of kind 'log', written once the day is over, from that day's events: the cards
// finished, built and ready for release, started and filed, grouped by area, each with its card id so the page links
// it, and the questions answered that day. With ANTHROPIC_API_KEY set, Claude writes a short paragraph that goes on
// top; without the key, or when that call fails or declines, the log is written all the same. The watcher's poll is
// the clock (src/index.js): each poll writes at most one missing day, so once the key is saved the last 30 days fill
// in on the first runs. Without the key only yesterday is written, so no day loses its paragraph for good.
// A log is never edited (notes are append only); the unique index in migration 0027 keeps it to one per day.
import { openEvent, closeEvent } from "./cards.js";
import { dayIn, startOfDay, zoneOf } from "./zone.js";

const BRAIN = { name: "Brain", kind: "assistant" };
const BACKFILL_DAYS = 30;
const BACKFILL_WEEKS = 26;
const MAX_TEXT = 8000;
const MAX_WEEK_TEXT = 20000;
const shortDay = (day) => new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
const DAY_PROMPT = "You write the overview at the top of a business owner's daily work log. From the list of what got done that day, write one plain paragraph of three to five sentences: what was achieved, what moved forward, and what was decided. Name the actual work. No headings, no lists, no preamble, no dashes. American spelling.";
const WEEK_PROMPT = "You write the overview at the top of a business owner's weekly recap. From the list of what got done that week, write one or two plain paragraphs, five to eight sentences in all: the main things achieved, what moved forward in each area of the business, and the decisions made. Name the actual work. No headings, no lists, no preamble, no dashes. American spelling.";
// The furthest a card got that day, highest first. A card filed and finished the same day shows once, as finished.
const STEPS = [["done", "Finished"], ["staging", "Built, ready for release"], ["progress", "Started"], ["create", "Filed"]];
const RANK = new Map(STEPS.map(([k], i) => [k, STEPS.length - i]));
const LABEL = new Map(STEPS);

const stamp = (ms) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const noDashes = (s) => String(s).replace(/\s*[\u2013\u2014]\s*/g, ", ");
const longDay = (day) => new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" });

/** The UTC start and end, as events store them, of a day (YYYY-MM-DD) in a time zone. */
export const dayBounds = (zone, day) => [stamp(startOfDay(zone, day)), stamp(startOfDay(zone, addDays(day, 1)))];

/** The Monday (YYYY-MM-DD) of the Monday to Sunday week a day falls in. */
export function weekOf(day) {
  const t = new Date(day + "T12:00:00Z");
  return new Date(t.getTime() - ((t.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
}
export const addDays = (day, n) => new Date(Date.parse(day + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);

/** The UTC start and end of the week, in a time zone, that starts on a Monday. */
export const weekBounds = (zone, monday) => [stamp(startOfDay(zone, monday)), stamp(startOfDay(zone, addDays(monday, 7)))];

/** What happened on one day, as the text of its log (without the summary paragraph), and how many items. */
export async function buildWorkLog(db, day) {
  const [from, to] = dayBounds(await zoneOf(db), day);
  return buildRange(db, from, to, "Work log for " + longDay(day), "this day", MAX_TEXT, { day });
}

/** P237 (the owner, 16 Dec: "have a daily and weekly recap ability"): the same log for a Monday to Sunday week. */
export async function buildWeekLog(db, monday) {
  const [from, to] = weekBounds(await zoneOf(db), monday);
  return buildRange(db, from, to, "Weekly recap for " + shortDay(monday) + " to " + longDay(addDays(monday, 6)), "this week", MAX_WEEK_TEXT, { day: monday });
}

/** The cards that moved, and the questions answered, between two UTC stamps, as structured items. */
export async function rangeItems(db, from, to) {
  const rows = await db.all(
    "SELECT e.card_id, e.kind, e.changes_json, c.title, c.area FROM events e JOIN cards c ON c.tenant_id = ?1 AND c.id = e.card_id"
    + " WHERE e.tenant_id = ?1 AND e.state = 'done' AND e.kind IN ('create', 'update') AND e.at >= ?2 AND e.at < ?3 ORDER BY e.id", from, to);
  const best = new Map();
  for (const r of rows) {
    let step = null;
    if (r.kind === "create") step = "create";
    else { let ch = {}; try { ch = JSON.parse(r.changes_json || "{}"); } catch {} if (Array.isArray(ch.lane) && RANK.has(ch.lane[1]) && ch.lane[1] !== "create") step = ch.lane[1]; }
    if (!step) continue;
    const had = best.get(r.card_id);
    if (!had || RANK.get(step) > RANK.get(had.step)) best.set(r.card_id, { step, title: r.title, area: r.area || "Other", id: r.card_id });
  }
  const asks = await db.all(
    "SELECT a.card_id, a.text, a.answer, c.area FROM asks a LEFT JOIN cards c ON c.tenant_id = ?1 AND c.id = a.card_id"
    + " WHERE a.tenant_id = ?1 AND a.state = 'answered' AND a.answered_at >= ?2 AND a.answered_at < ?3 ORDER BY a.answered_at", from, to);
  return { best, asks };
}

async function buildRange(db, from, to, head, span, max, extra) {
  const { best, asks } = await rangeItems(db, from, to);
  const day = extra.day;
  const count = best.size + asks.length;
  if (!count) return { day, count, text: head + "\n\nNo card activity was recorded " + span + "." };
  const areas = new Map();
  for (const c of best.values()) { if (!areas.has(c.area)) areas.set(c.area, []); areas.get(c.area).push(c); }
  const parts = [];
  for (const area of [...areas.keys()].sort((a, b) => (a === "Other") - (b === "Other") || a.localeCompare(b))) {
    const lines = areas.get(area).sort((a, b) => RANK.get(b.step) - RANK.get(a.step) || a.title.localeCompare(b.title))
      .map((c) => `- ${LABEL.get(c.step)}: ${c.title} (card ${c.id.slice(0, 8)})`);
    parts.push(area + "\n" + lines.join("\n"));
  }
  if (asks.length) parts.push("Decisions\n" + asks.map((a) => `- Decided: ${a.text} ${a.answer || ""}`.trim() + ` (card ${String(a.card_id).slice(0, 8)})`).join("\n"));
  const tally = STEPS.map(([k, l]) => [l, [...best.values()].filter((c) => c.step === k).length]).filter(([, n]) => n).map(([l, n]) => `${n} ${l.toLowerCase()}`);
  if (asks.length) tally.push(`${asks.length} decided`);
  let text = noDashes(head + "\n\n" + parts.join("\n\n") + "\n\nIn all: " + tally.join(", ") + ".");
  if (text.length > max) text = text.slice(0, max - 40).replace(/\n[^\n]*$/, "") + "\n(and more, cut to fit)";
  return { day, count, text };
}

/**
 * A short paragraph about the day from Claude, or null. Never throws. Plain fetch, as the Brain calls its other
 * services (src/auth.js, src/google.js), so the Worker keeps no dependencies.
 */
export async function summarize(env, log, fetchFn = fetch, system = DAY_PROMPT) {
  const key = env && env.ANTHROPIC_API_KEY;
  if (!key || !log.count) return null;
  try {
    const r = await fetchFn("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2026-10-21", "anthropic-beta": "server-side-fallback-2026-07-01" },
      body: JSON.stringify({
        model: env.WORKLOG_MODEL || "claude-opus-5-5",
        max_tokens: 4000,
        output_config: { effort: "low" },
        fallbacks: "default",
        system,
        messages: [{ role: "user", content: log.text }],
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (!r.ok) { console.log("work log summary failed: " + r.status); return null; }
    const m = await r.json();
    if (m.stop_reason === "refusal") return null;
    const text = (m.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    return text ? noDashes(text).slice(0, 3000) : null;
  } catch (e) {
    console.log("work log summary failed: " + ((e && e.message) || e));
    return null;
  }
}

/** Write the log of one day, unless it is already written. Returns the note's text, or null when it existed. */
async function writeWorkLog(env, db, day, fetchFn) {
  if (await db.first("SELECT id FROM notes WHERE tenant_id = ?1 AND kind = 'log' AND day = ?2", day)) return null;
  const log = await buildWorkLog(db, day);
  const para = await summarize(env, log, fetchFn);
  const text = para ? log.text.replace(/\n\n/, "\n\n" + para + "\n\n") : log.text;
  const id = crypto.randomUUID();
  const ev = await openEvent(db, { subject: `note:${id}`, actor: BRAIN, kind: "note", changes: { note: { day, kind: "log", items: log.count, summary: !!para } } });
  try {
    await db.run("INSERT INTO notes (tenant_id, id, day, kind, text, created_by, created_by_kind) VALUES (?1, ?2, ?3, 'log', ?4, ?5, ?6)", id, day, text, BRAIN.name, BRAIN.kind);
  } catch (e) {
    // Two polls at once: the unique index let the other one write it.
    await closeEvent(db, ev, "refused", "already written");
    return null;
  }
  await closeEvent(db, ev, "done");
  return text;
}

/**
 * The oldest day of the last 30 that is over and has no log yet, written now. One day per call, so a poll stays short.
 * Days before the workspace's first card activity are skipped. Returns { day, text } or null when every day is written.
 */
export async function catchUpWorkLog(env, db, { now = Date.now(), day = null, fetchFn = fetch } = {}) {
  if (day) { const text = await writeWorkLog(env, db, day, fetchFn); return text ? { day, text } : null; }
  const zone = await zoneOf(db);
  const today = dayIn(zone, now);
  // The oldest event never changes once there is one, and finding it walks every event, so it is kept (P200).
  let first = db.kept.get("first event");
  if (!first) { first = await db.first("SELECT MIN(at) AS at FROM events WHERE tenant_id = ?1 AND card_id IS NOT NULL"); if (first && first.at) db.kept.set("first event", first); }
  if (!first || !first.at) return null;
  const firstDay = dayIn(zone, Date.parse(first.at.replace(" ", "T") + "Z"));
  // Without an API key only yesterday is written. Logs are never edited, so the older days wait for the key and are
  // then filled in with their summary paragraphs.
  const back = env && env.ANTHROPIC_API_KEY ? BACKFILL_DAYS : 1;
  const days = [];
  for (let i = back; i >= 1; i--) {
    const d = dayIn(zone, now - i * 86400000);
    if (d >= firstDay && d < today && !days.includes(d)) days.push(d);
  }
  if (!days.length) return null;
  const have = new Set((await db.all("SELECT day FROM notes WHERE tenant_id = ?1 AND kind = 'log' AND day >= ?2", days[0])).map((r) => r.day));
  const missing = days.find((d) => !have.has(d));
  if (!missing) return null;
  const text = await writeWorkLog(env, db, missing, fetchFn);
  return text ? { day: missing, text } : null;
}

/** Write the recap of one Monday to Sunday week, unless it is already written. Kept as a note of kind 'week' on its Monday. */
async function writeWeekLog(env, db, monday, fetchFn) {
  if (await db.first("SELECT id FROM notes WHERE tenant_id = ?1 AND kind = 'week' AND day = ?2", monday)) return null;
  const log = await buildWeekLog(db, monday);
  const para = await summarize(env, log, fetchFn, WEEK_PROMPT);
  const text = para ? log.text.replace(/\n\n/, "\n\n" + para + "\n\n") : log.text;
  const id = crypto.randomUUID();
  const ev = await openEvent(db, { subject: `note:${id}`, actor: BRAIN, kind: "note", changes: { note: { day: monday, kind: "week", items: log.count, summary: !!para } } });
  try {
    await db.run("INSERT INTO notes (tenant_id, id, day, kind, text, created_by, created_by_kind) VALUES (?1, ?2, ?3, 'week', ?4, ?5, ?6)", id, monday, text, BRAIN.name, BRAIN.kind);
  } catch (e) {
    await closeEvent(db, ev, "refused", "already written");
    return null;
  }
  await closeEvent(db, ev, "done");
  return text;
}

/**
 * The oldest finished week with no recap yet, written now; one per call, like the daily log. With an API key every
 * week since the workspace began is filled in; without one only last week, so no week loses its paragraph for good.
 */
export async function catchUpWeekLog(env, db, { now = Date.now(), monday = null, fetchFn = fetch } = {}) {
  if (monday) { const text = await writeWeekLog(env, db, monday, fetchFn); return text ? { monday, text } : null; }
  const zone = await zoneOf(db);
  const thisWeek = weekOf(dayIn(zone, now));
  let first = db.kept.get("first event");
  if (!first) { first = await db.first("SELECT MIN(at) AS at FROM events WHERE tenant_id = ?1 AND card_id IS NOT NULL"); if (first && first.at) db.kept.set("first event", first); }
  if (!first || !first.at) return null;
  const firstWeek = weekOf(dayIn(zone, Date.parse(first.at.replace(" ", "T") + "Z")));
  const weeks = [];
  for (let w = addDays(thisWeek, -7); w >= firstWeek && weeks.length < BACKFILL_WEEKS; w = addDays(w, -7)) weeks.unshift(w);
  const want = env && env.ANTHROPIC_API_KEY ? weeks : weeks.slice(-1);
  if (!want.length) return null;
  const have = new Set((await db.all("SELECT day FROM notes WHERE tenant_id = ?1 AND kind = 'week' AND day >= ?2", want[0])).map((r) => r.day));
  const missing = want.find((w) => !have.has(w));
  if (!missing) return null;
  const text = await writeWeekLog(env, db, missing, fetchFn);
  return text ? { monday: missing, text } : null;
}

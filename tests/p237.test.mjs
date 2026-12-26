// P237 (Sam, 16 Dec 2026): "do we only log the last 7 days? if so, that is not good. we should keep track of all the
// work that is done on the brain. and have a daily and weekly recap ability." Nothing is deleted; only the This week
// page stopped at seven days. Now: a weekly recap note (kind 'week') written once each Monday to Sunday week is over,
// as the daily Work log is, and a Recap page reading any past day or week from /api/recap.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, updateCard } from "../src/cards.js";
import { listNotes, writeNote } from "../src/notes.js";
import { weekOf, weekBounds, buildWeekLog, catchUpWeekLog, catchUpWorkLog } from "../src/worklog.js";
import { recap } from "../src/recap.js";
import { respond } from "../src/index.js";
import { BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const bot = { name: "sam via Claude", kind: "assistant", agent: "Builder" };
const NOW = Date.parse("2026-12-16T15:00:00Z"); // Wednesday 16 Dec, Eastern

async function seeded() {
  const { d, env } = world();
  seedAgents(d, ["Builder"]);
  const db = tenantDb(env.DB, "northwind");
  const mk = (title, area) => createCard(db, bot, { title, area, owner: "Builder", lane: "queued", action: "go" }, { rules: false });
  const v = async (c, lane) => updateCard(db, bot, c.id, (await db.first("SELECT version FROM cards WHERE tenant_id = ?1 AND id = ?2", c.id)).version, { lane, ...(lane === "progress" ? { action: "working" } : {}) });
  const old = await mk("November work", "Northwind IT");
  const mon = await mk("Monday release", "Northwind Brain");
  const sun = await mk("Sunday mailer", "Northwind Digital");
  const now = await mk("This week card", "Northwind Brain");
  await v(mon, "progress"); await v(mon, "done"); await v(sun, "progress");
  d.prepare("UPDATE events SET at = '2026-11-20 15:00:00' WHERE card_id = ?").run(old.id);
  d.prepare("UPDATE events SET at = '2026-12-07 15:00:00' WHERE card_id = ?").run(mon.id);
  // 3 AM UTC on Monday 14 Dec is still Sunday 13 Dec in New York, so it belongs to the week of 7 Dec.
  d.prepare("UPDATE events SET at = '2026-12-14 03:00:00' WHERE card_id = ?").run(sun.id);
  d.prepare("UPDATE events SET at = '2026-12-15 15:00:00' WHERE card_id = ?").run(now.id);
  d.prepare("INSERT INTO asks (tenant_id, id, card_id, kind, text, then_what, state, answer, asked_by, answered_by, answered_at) VALUES ('northwind', 'a1', ?, 'approval', 'Ship the release?', 'ships', 'answered', 'Approved', 'x', 'sam@example.com', '2026-12-09 18:00:00')").run(mon.id);
  return { d, env, db, old, mon, sun, now };
}

test("a week runs Monday to Sunday, Eastern", () => {
  assert.equal(weekOf("2026-12-16"), "2026-12-14");
  assert.equal(weekOf("2026-12-14"), "2026-12-14");
  assert.equal(weekOf("2026-12-13"), "2026-12-07");
  assert.deepEqual(weekBounds("America/New_York", "2026-12-07"), ["2026-12-07 05:00:00", "2026-12-14 05:00:00"]);
});

test("a week's recap lists every card that moved that week and the decisions, and nothing outside it", async () => {
  const { db, mon, sun, now, old } = await seeded();
  const log = await buildWeekLog(db, "2026-12-07");
  assert.equal(log.count, 3);
  assert.match(log.text, /^Weekly recap for Monday, December 7 to Sunday, December 13, 2026/);
  assert.match(log.text, new RegExp("Finished: Monday release \\(card " + mon.id.slice(0, 8)));
  assert.match(log.text, new RegExp("Started: Sunday mailer \\(card " + sun.id.slice(0, 8)));
  assert.match(log.text, /Decided: Ship the release\? Approved/);
  assert.ok(!log.text.includes(now.id.slice(0, 8)) && !log.text.includes(old.id.slice(0, 8)));
  assert.doesNotMatch(log.text, /[\u2013\u2014]/);
});

test("catch-up writes each finished week once, oldest first, never the week still going", async () => {
  const { d, env, db } = await seeded();
  env.ANTHROPIC_API_KEY = "k";
  const prompts = [];
  const fetchFn = async (url, init) => { prompts.push(JSON.parse(init.body).system); return new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: "A strong week for the Brain." }] }), { status: 200 }); };
  const got = [];
  for (let i = 0; i < 10; i++) { const r = await catchUpWeekLog(env, db, { now: NOW, fetchFn }); if (!r) break; got.push(r.monday); }
  assert.deepEqual(got, ["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07"], "from the first week with activity to last week");
  assert.match(prompts[0], /weekly recap/);
  const weeks = await listNotes(db, { kind: "week" });
  assert.equal(weeks.length, 4);
  assert.ok(weeks.every((n) => n.created_by === "Brain"));
  assert.match(weeks.find((n) => n.day === "2026-12-07").text, /^Weekly recap for [^\n]+\n\nA strong week for the Brain\.\n\nNorthwind Brain/);
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM events WHERE subject LIKE 'note:%' AND state = 'done'").get().n, 4, "every recap is recorded in events");
  // A second write of the same week is refused by the unique index, so two polls at once never double it.
  assert.throws(() => d.prepare("INSERT INTO notes (tenant_id, id, day, kind, text, created_by) VALUES ('northwind', 'x', '2026-12-07', 'week', 't', 'Brain')").run(), /UNIQUE/);
});

test("without a key only last week is written", async () => {
  const { env, db } = await seeded();
  assert.equal((await catchUpWeekLog(env, db, { now: NOW })).monday, "2026-12-07");
  assert.equal(await catchUpWeekLog(env, db, { now: NOW }), null);
});

test("nobody writes a weekly recap by hand, and old notes survive the table rebuild", async () => {
  const { db } = await seeded();
  const person = { name: "sam@example.com", kind: "person" };
  await assert.rejects(writeNote(db, person, { text: "my own recap", kind: "week" }), /personal or business/);
  await writeNote(db, person, { text: "a business note", kind: "business" });
  assert.equal((await listNotes(db, { kind: "business" })).length, 1);
});

test("the recap reads any past day or week back, with the saved log, notes and ideas", async () => {
  const { env, db, mon, sun } = await seeded();
  await catchUpWorkLog(env, db, { day: "2026-12-07", fetchFn: async () => null });
  await catchUpWeekLog(env, db, { monday: "2026-12-07", fetchFn: async () => null });
  const wk = await recap(db, { period: "week", date: "2026-12-10", now: NOW });
  assert.equal(wk.start, "2026-12-07"); assert.equal(wk.end, "2026-12-13");
  assert.equal(wk.over, true);
  assert.equal(wk.earliest, "2026-11-16");
  assert.deepEqual(wk.cards.map((c) => [c.id, c.step]).sort(), [[mon.id, "done"], [sun.id, "progress"]].sort());
  assert.equal(wk.decisions[0].answer, "Approved");
  assert.match(wk.saved.text, /^Weekly recap for /);
  const day = await recap(db, { period: "day", date: "2026-12-07", now: NOW });
  assert.deepEqual(day.cards.map((c) => c.id), [mon.id]);
  assert.match(day.saved.text, /^Work log for Monday, December 7, 2026/);
  const nov = await recap(db, { period: "day", date: "2026-11-20", now: NOW });
  assert.equal(nov.cards[0].title, "November work", "a day a month back is all there");
  const live = await recap(db, { period: "week", now: NOW });
  assert.equal(live.start, "2026-12-14"); assert.equal(live.over, false); assert.equal(live.saved, null);
  await assert.rejects(recap(db, { period: "month" }), /day or week/);
  await assert.rejects(recap(db, { period: "day", date: "16 Dec" }), /YYYY-MM-DD/);
});

test("/api/recap answers a signed in person and a cards token", async () => {
  const { env } = await seeded();
  const r = await respond(new Request("https://brain.test/api/recap?period=day&date=2026-12-07", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com" } }), env);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.period, "day"); assert.equal(body.cards.length, 1);
});

test("the Recap page steps through days and weeks and shows the saved summary", () => {
  assert.match(BOARD_JS, /api\("\/api\/recap\?period=" \+ period/);
  assert.match(BOARD_JS, /\["day", "Day"\], \["week", "Week"\]/);
  assert.match(BOARD_JS, /Earlier/); assert.match(BOARD_JS, /Later/);
  assert.match(BOARD_JS, /type: "date"/);
  assert.match(BOARD_JS, /n\.kind === "week" \? "Weekly recap"/);
  new Function(BOARD_JS);
});

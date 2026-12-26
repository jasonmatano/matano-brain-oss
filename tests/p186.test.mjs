// P186 (card fb41da13, Sam 6 Dec): "an automatically built daily log so i can track and capture the work that i have
// done ... a solid overview of what was achieved through the day so i can search back and track progress." He chose
// the log plus an AI summary paragraph. Each Eastern day gets one Work log note, written once after the day ends from
// that day's card activity (finished, ready for release, started, filed, and the questions answered), grouped by area,
// with each card's id so it links. With an API key the Brain asks Claude for a short paragraph on top; without one, or
// if that call fails, the log is still written. The watcher's poll is the clock: one missing day per poll, the last 30
// days filled in on the first runs. A log is a note, so the Notes page and Library search find it.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, updateCard } from "../src/cards.js";
import { listNotes, writeNote } from "../src/notes.js";
import { searchLibrary } from "../src/library.js";
import { dayBounds, buildWorkLog, catchUpWorkLog } from "../src/worklog.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const bot = { name: "sam via Claude", kind: "assistant", agent: "Builder" };
const DAY = "2026-12-03"; // Eastern standard time: the day runs 05:00Z to 05:00Z
const NOW = Date.parse("2026-12-06T12:00:00Z");

async function seeded() {
  const { d, env } = world();
  seedAgents(d, ["Builder"]);
  const db = tenantDb(env.DB, "northwind");
  const mk = (title, area) => createCard(db, bot, { title, area, owner: "Builder", lane: "queued", action: "go" }, { rules: false });
  const done = await mk("Ship the error record", "Northwind Brain");
  const started = await mk("Mailer for Nadia's Pizza", "Northwind Digital");
  const filed = await mk("Look at the 3CX queue", "Northwind IT");
  const late = await mk("Next day work", "Northwind Brain");
  const v = async (c, lane) => updateCard(db, bot, c.id, (await db.first("SELECT version FROM cards WHERE tenant_id = ?1 AND id = ?2", c.id)).version, { lane, ...(lane === "progress" ? { action: "working" } : {}) });
  await v(done, "progress"); await v(done, "done"); await v(started, "progress"); await v(late, "progress");
  // Everything happened on DAY, except the filing of the cards a week before, and late's start just after DAY ended.
  d.prepare("UPDATE events SET at = '2026-12-03 14:00:00' WHERE card_id IS NOT NULL").run();
  d.prepare("UPDATE events SET at = '2026-11-26 14:00:00' WHERE kind = 'create' AND card_id != ?").run(filed.id);
  d.prepare("UPDATE events SET at = '2026-12-04 05:00:00' WHERE card_id = ? AND kind = 'update'").run(late.id);
  // 2:30 AM UTC on 4 Dec is still 3 Dec in New York.
  d.prepare("UPDATE events SET at = '2026-12-04 02:30:00' WHERE card_id = ? AND kind = 'create'").run(filed.id);
  d.prepare("INSERT INTO asks (tenant_id, id, card_id, kind, text, then_what, state, answer, asked_by, answered_by, answered_at) VALUES ('northwind', 'a1', ?, 'decision', 'Ship it tonight?', 'ships', 'answered', 'Yes, tonight', 'x', 'sam@example.com', '2026-12-03 20:00:00')").run(done.id);
  return { d, env, db, done, started, filed, late };
}

test("an Eastern day's bounds follow daylight saving time", () => {
  assert.deepEqual(dayBounds("America/New_York", "2026-12-03"), ["2026-12-03 05:00:00", "2026-12-04 05:00:00"]);
  assert.deepEqual(dayBounds("America/New_York", "2026-07-04"), ["2026-07-04 04:00:00", "2026-07-05 04:00:00"]);
});

test("a day's log lists what was finished, started, filed and answered, by area, with card ids", async () => {
  const { db, done, started, filed, late } = await seeded();
  const log = await buildWorkLog(db, DAY);
  assert.equal(log.count, 4);
  const t = log.text;
  assert.match(t, /^Work log for Thursday, December 3, 2026/);
  assert.match(t, new RegExp("Northwind Brain\\n- Finished: Ship the error record \\(card " + done.id.slice(0, 8) + "\\)"));
  assert.match(t, new RegExp("Northwind Digital\\n- Started: Mailer for Nadia's Pizza \\(card " + started.id.slice(0, 8) + "\\)"));
  assert.match(t, new RegExp("Northwind IT\\n- Filed: Look at the 3CX queue \\(card " + filed.id.slice(0, 8) + "\\)"));
  assert.match(t, /Decided: Ship it tonight\? Yes, tonight/);
  assert.doesNotMatch(t, /Started: Ship the error record/, "a card shows once, at the furthest it got");
  assert.ok(!t.includes(late.id.slice(0, 8)), "work after the day ended is not in it");
  assert.doesNotMatch(t, /[\u2013\u2014]/);
});

test("catch-up writes one missing day per call, oldest first, never twice and never today, and search finds it", async () => {
  const { d, env, db } = await seeded();
  env.ANTHROPIC_API_KEY = "k";
  const fetchFn = async () => new Response("down", { status: 500 });
  const first = await catchUpWorkLog(env, db, { now: NOW, fetchFn });
  assert.equal(first.day, "2026-11-26", "starts at the first day with activity, not 30 empty days");
  const days = [];
  for (let i = 0; i < 20; i++) { const r = await catchUpWorkLog(env, db, { now: NOW, fetchFn }); if (!r) break; days.push(r.day); }
  assert.deepEqual(days, ["2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
  assert.equal(await catchUpWorkLog(env, db, { now: NOW, fetchFn }), null, "today is not written until it is over");
  const logs = await listNotes(db, { kind: "log" });
  assert.equal(logs.length, 10);
  assert.equal(new Set(logs.map((n) => n.day)).size, 10);
  assert.ok(logs.every((n) => n.kind === "log" && n.created_by === "Brain"));
  assert.match(logs.find((n) => n.day === "2026-11-29").text, /No card activity/);
  const lib = await searchLibrary(db, { q: "Nadia's" });
  assert.ok(lib.notes.some((n) => n.kind === "log" && n.day === DAY));
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM events WHERE subject LIKE 'note:%' AND state = 'done'").get().n, 10, "every log is recorded in events");
});

test("without an API key only yesterday is written, so the older days keep their place for a paragraph", async () => {
  const { env, db } = await seeded();
  assert.equal((await catchUpWorkLog(env, db, { now: NOW })).day, "2026-12-05");
  assert.equal(await catchUpWorkLog(env, db, { now: NOW }), null);
  assert.deepEqual((await listNotes(db, { kind: "log" })).map((n) => n.day), ["2026-12-05"]);
});

test("with an API key, Claude's paragraph goes on top; the request is the current API and the reply loses its dashes", async () => {
  const { env, db } = await seeded();
  env.ANTHROPIC_API_KEY = "test-key";
  let seen = null;
  const fetchFn = async (url, init) => { seen = { url, init, body: JSON.parse(init.body) }; return new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "A good day \u2014 the error record shipped." }] }), { status: 200 }); };
  const r = await catchUpWorkLog(env, db, { now: NOW, day: DAY, fetchFn });
  assert.equal(seen.url, "https://api.anthropic.com/v1/messages");
  assert.equal(seen.init.headers["x-api-key"], "test-key");
  assert.equal(seen.init.headers["anthropic-version"], "2026-10-21");
  assert.equal(seen.body.model, "claude-opus-5-5");
  assert.equal(seen.body.temperature, undefined);
  assert.match(seen.body.messages[0].content, /Ship the error record/);
  assert.match(r.text, /^Work log for Thursday, December 3, 2026\n\nA good day, the error record shipped\.\n\n/);
});

test("without a key there is no call; a failed or refused call still writes the log", async () => {
  for (const [key, reply] of [[null, null], ["k", () => new Response("overloaded", { status: 529 })], ["k", () => new Response(JSON.stringify({ stop_reason: "refusal", content: [] }), { status: 200 })], ["k", () => { throw new TypeError("fetch failed"); }]]) {
    const { env, db } = await seeded();
    if (key) env.ANTHROPIC_API_KEY = key;
    let calls = 0;
    const r = await catchUpWorkLog(env, db, { now: NOW, day: DAY, fetchFn: async () => { calls++; return reply(); } });
    assert.equal(calls, key ? 1 : 0);
    assert.match(r.text, /^Work log for Thursday, December 3, 2026\n\nNorthwind Brain/);
    assert.equal((await listNotes(db, { kind: "log" })).length, 1);
  }
});

test("nobody can write a Work log by hand", async () => {
  const { env } = world();
  const db = tenantDb(env.DB, "northwind");
  await assert.rejects(writeNote(db, { name: "sam@example.com", kind: "person" }, { text: "my own log", kind: "log" }), /personal or business/);
});

test("the watcher's poll writes yesterday's log once", async () => {
  const { respond } = await import("../src/index.js");
  const { env, db } = await seeded();
  const poll = () => respond(new Request("https://brain.test/api/wake?agents=Builder&instance=host:1", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "watcher", "x-brain-role": "assistant" } }), env);
  assert.equal((await poll()).status, 200);
  assert.equal((await listNotes(db, { kind: "log" })).length, 1);
  await poll();
  const logs = await listNotes(db, { kind: "log" });
  assert.equal(logs.length, 1);
  const { dayIn } = await import("../src/zone.js");
  assert.equal(logs[0].day, dayIn("America/New_York", Date.now() - 86400000));
});

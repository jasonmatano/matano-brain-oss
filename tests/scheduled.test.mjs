// An ask for later stays out of the person's queue until its time, and its card is snoozed by the Brain (card d0c637c1).
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, getCard, updateCard } from "../src/cards.js";
import { answerAsk, askPerson, cleanAsk, cleanNotBefore, laterDay, listAsks, withdrawAsk } from "../src/asks.js";
import { bringBackNow, pendCard, returnDue } from "../src/pend.js";
import { sweepOldAsks } from "../src/oldasks.js";
import { timeIn } from "../src/zone.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const fresh = () => { const { d, env } = world(); seedAgents(d, ["Builder"]); return { d, db: tenantDb(env.DB, "northwind") }; };
const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant", agent: "Builder" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
const HOUR = 3600000, iso = (h) => new Date(Date.now() + h * HOUR).toISOString();
const working = (db) => createCard(db, bot, { title: "Test the phone menu", lane: "progress", owner: "Builder", action: "Ask for a call" });
const call = { kind: "action", text: "Call the sample number and press 2 on your cell", then: "The menu is marked final.", how: "1. Call the number.\n2. Press 2." };
const now = { ...call, text: "Read the greeting and say if it sounds right" };
const queue = async (db) => (await listAsks(db)).map((a) => a.text);

test("an ask for later snoozes its card, and both come back at the time", async () => {
  const { db } = fresh(), c = await working(db), at = iso(72);
  const r = await askPerson(db, bot, c.id, [{ ...call, not_before: at }]);
  const card = await getCard(db, c.id);
  assert.deepEqual([card.lane, card.pend_by, card.pend_from, card.pend_until], ["pending", "Brain", "needs", at.slice(0, 19).replace("T", " ")]);
  assert.equal(r.snoozed_until, card.pend_until);
  assert.deepEqual(await queue(db), []);
  assert.deepEqual(await returnDue(db, Date.now() + 71 * HOUR), []);
  assert.equal((await returnDue(db, Date.parse(at) + 1000)).length, 1);
  assert.equal((await getCard(db, c.id)).lane, "needs");
});

test("an ask that can be done now keeps the card, and the later one stays hidden until the first is answered", async () => {
  const { db } = fresh(), c = await working(db);
  const r = await askPerson(db, bot, c.id, [now, { ...call, not_before: iso(72) }]);
  assert.equal(r.snoozed_until, undefined);
  assert.equal((await getCard(db, c.id)).lane, "needs");
  assert.deepEqual(await queue(db), [now.text]);
  await answerAsk(db, person, r.asks.find((a) => a.text === now.text).id, { done: true });
  assert.equal((await getCard(db, c.id)).lane, "pending");
});

test("a later ask on its own time shows even when the card is not snoozed", async () => {
  const { d, db } = fresh(), c = await working(db);
  await askPerson(db, bot, c.id, [now, { ...call, not_before: iso(2) }]);
  d.prepare("UPDATE asks SET not_before = datetime('now', '-1 minute') WHERE not_before IS NOT NULL").run();
  assert.equal((await queue(db)).length, 2);
});

test("a person who brings the card back, or moves it, sees the ask at once and it is not snoozed again", async () => {
  for (const back of [(db, c) => bringBackNow(db, person, c.id), (db, c) => updateCard(db, person, c.id, c.version, { lane: "needs" })]) {
    const { db } = fresh(), c = await working(db);
    await askPerson(db, bot, c.id, [{ ...call, not_before: iso(72) }]);
    await back(db, await getCard(db, c.id));
    assert.equal((await getCard(db, c.id)).lane, "needs");
    assert.deepEqual(await queue(db), [call.text]);
  }
});

test("a person's own snooze wins over the asker's time", async () => {
  const { db } = fresh(), c = await working(db);
  await askPerson(db, bot, c.id, [{ ...call, not_before: iso(72) }]);
  await pendCard(db, person, c.id, (await getCard(db, c.id)).version, iso(5));
  await returnDue(db, Date.now() + 6 * HOUR);
  assert.deepEqual(await queue(db), [call.text]);
});

test("the owner can still ask, correct, withdraw and work on a card the Brain snoozed, but not one a person snoozed", async () => {
  const { db } = fresh(), c = await working(db);
  const { asks: [a] } = await askPerson(db, bot, c.id, [{ ...call, not_before: iso(72) }]);
  await askPerson(db, bot, c.id, [{ ...call, not_before: iso(48) }], { replaces: [a.id] });
  assert.equal((await getCard(db, c.id)).pend_until.slice(0, 13), iso(48).slice(0, 13).replace("T", " "));
  await askPerson(db, bot, c.id, [now]);
  assert.equal((await getCard(db, c.id)).lane, "needs");
  assert.deepEqual(await queue(db), [now.text]);
  const mine = (await listAsks(db))[0];
  await withdrawAsk(db, bot, mine.id, { reason: "the greeting is being recorded again", next: "Record the greeting again" });
  assert.equal((await getCard(db, c.id)).lane, "pending");
  await withdrawAsk(db, bot, a.id, { reason: "the menu changed, so no call is needed", next: "Build the new menu" });
  const free = await getCard(db, c.id);
  assert.deepEqual([free.lane, free.action, free.pend_until], ["progress", "Build the new menu", undefined]);

  const p = await working(db);
  await pendCard(db, person, p.id, p.version, iso(5));
  await assert.rejects(askPerson(db, bot, p.id, [now]), is(409, /pended this card/));
});

test("an action that names a later day says when it can be done", () => {
  const at = { zone: "America/New_York", now: Date.parse("2026-12-26T12:00:00Z") };
  const text = "Call the sample at 555-0100 on Tuesday 29 Dec, between 10:30 am and 6:30 pm ET, and press 2";
  assert.throws(() => cleanAsk({ ...call, text }, at), is(400, /later day \(29 Dec\).*not_before/s));
  assert.equal(cleanAsk({ ...call, text, not_before: "2026-12-29 10:30" }, at).not_before, "2026-12-29 15:30:00");
  assert.equal(cleanAsk({ ...call, text, not_before: "now" }, at).not_before, null);
  assert.equal(cleanAsk({ kind: "decision", text: "Which day should it launch, 4 January or 5 January?", then: "It is booked.", because: "Fewer launches that day.", options: [{ label: "4 January", means: "It goes out on Monday." }, { label: "5 January", means: "It goes out on Tuesday." }] }, at).not_before, null);
  const later = (t) => laterDay(t, "2026-12-26");
  for (const t of ["Call on Dec 29", "Call on 2026-12-29", "Call on January 4th", "Call after 10 am tomorrow", "Call on 4 Jan 2027"]) assert.ok(later(t), t);
  for (const t of ["Sign it by Tuesday 29 Dec", "Reply before the end of 29 Dec", "Pay the invoice from 10 December", "Call today, 26 Dec", "Reply by tomorrow", "Call at 10:30"]) assert.equal(later(t), null, t);
});

test("not_before is a real, coming time, on the workspace's clocks unless it names a zone", () => {
  const t = Date.parse("2026-12-26T12:00:00Z"), z = "America/New_York";
  assert.equal(cleanNotBefore("2026-12-29T10:30:00-05:00", z, t), "2026-12-29 15:30:00");
  assert.equal(cleanNotBefore("2027-07-01 09:00", z, t), "2027-07-01 13:00:00", "summer time");
  for (const bad of ["Tuesday", "2026-12-29", "2026-02-31 10:00", "2026-12-29 25:00", 5]) assert.throws(() => cleanNotBefore(bad, z, t), is(400), String(bad));
  assert.throws(() => cleanNotBefore("2026-12-26 06:00", z, t), is(400, /passed/));
  assert.throws(() => cleanNotBefore("2028-12-26 06:00", z, t), is(400, /at most/));
  assert.equal(new Date(timeIn(z, "2027-03-14", 12)).toISOString(), "2027-03-14T16:00:00.000Z", "the day the clocks change");
});

test("an ask for later is not old before its time has come", async () => {
  const { d, db } = fresh(), c = await working(db);
  await askPerson(db, bot, c.id, [now, { ...call, not_before: iso(24 * 9) }]);
  d.prepare("UPDATE asks SET renewed_at = datetime('now', '+30 days') WHERE not_before IS NULL").run();
  assert.deepEqual(await sweepOldAsks(db, Date.now() + 5 * 24 * HOUR), []);
  assert.equal((await sweepOldAsks(db, Date.now() + 13 * 24 * HOUR)).length, 1);
});

test("the board's own styles: the counts line clears the headline, and the asked tag keeps its own padding", async () => {
  const { page } = await import("../src/board.js").then((m) => ({ page: Object.values(m).filter((v) => typeof v === "string").join("") || String(Object.values(m).find((v) => typeof v === "function")) }));
  const margin = /#counts\{margin:(-?\d+)/.exec(page);
  assert.ok(margin && +margin[1] >= 0, "a negative top margin puts the counts over the headline");
  assert.doesNotMatch(page, /[},]\.talk\{/, "a bare .talk rule also matches .pill.talk and takes its padding");
});

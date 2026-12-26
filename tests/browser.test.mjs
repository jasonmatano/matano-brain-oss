// Steps in a website go to the browser session first, and the person gets what is left (card 613433fc).
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { addNote, createCard, getCard, updateCard } from "../src/cards.js";
import { answerAsk, askPerson, listAsks, withdrawAsk } from "../src/asks.js";
import { browserAgent, inBrowser } from "../src/browser.js";
import { sweepUnasked } from "../src/unasked.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant", agent: "Builder" }, web = { ...bot, agent: "Cowork-Web" };
const steps = { kind: "action", text: "Add a read-only key for the shop's account", how: "1. Open https://dash.example.com/keys\n2. Press Create key.\n3. Copy it.", then: "The setup continues." };
const left = { ...steps, text: "Press Create on the key form that is already filled in", how: "1. In the open tab, press Create key.\n2. Copy it." };
const own = { kind: "action", text: "Call the sample number and press 2", how: "1. Call it.\n2. Press 2.", then: "The menu is final." };
const roles = (d, name, list, ago = "-5 minutes") => d.prepare("UPDATE agents SET roles_json = ?, last_seen_at = datetime('now', ?) WHERE name = ?").run(JSON.stringify(list), ago, name);
function fresh({ seen = "-5 minutes" } = {}) {
  const { d, env } = world(); seedAgents(d, ["Builder", "Cowork-Web", "Marketer"]);
  roles(d, "Builder", ["Engineer"]); roles(d, "Cowork-Web", ["Browser work"], seen);
  return { d, db: tenantDb(env.DB, "northwind") };
}
const working = (db) => createCard(db, bot, { title: "Set up the shop", lane: "progress", owner: "Builder", action: "Ask for the key" });
const queue = async (db) => (await listAsks(db)).map((a) => a.text);
const lines = (d, to) => d.prepare("SELECT text FROM card_log WHERE to_agent = ? ORDER BY id").all(to).map((r) => r.text);
const later = (d) => d.prepare("UPDATE asks SET browser_until = datetime('now', '-1 minute') WHERE browser_until IS NOT NULL").run();

test("browser steps go to the browser session, then what is left goes to the person, and the answer to the asker", async () => {
  const { d, db } = fresh(), c = await working(db);
  const r = await askPerson(db, bot, c.id, [steps]);
  assert.equal(r.browser_first[0].agent, "Cowork-Web");
  assert.deepEqual(await queue(db), []);
  const held = await getCard(db, c.id);
  assert.deepEqual([held.lane, held.owner], ["progress", "Builder"]); assert.match(held.action, /Cowork-Web does the browser steps first/);
  const [line] = lines(d, "Cowork-Web");
  assert.ok(line.includes(r.asks[0].id) && line.includes("dash.example.com/keys") && /Stop before signing in/.test(line));
  const now = await askPerson(db, web, c.id, [left], { replaces: [r.asks[0].id] });
  assert.equal(now.asks[0].id, r.asks[0].id);
  assert.deepEqual(await queue(db), [left.text]);
  assert.equal((await getCard(db, c.id)).lane, "needs");
  const [ask] = await listAsks(db);
  assert.equal(ask.asked_by_agent, "Builder");
  await answerAsk(db, person, ask.id, { done: true, seen: ask.edited_at });
  assert.equal(lines(d, "Builder").length, 1);
  assert.deepEqual([(await getCard(db, c.id)).lane, (await getCard(db, c.id)).owner], ["queued", "Builder"]);
});

test("with no word from the browser session the person gets the ask as it was written", async () => {
  const { d, db } = fresh(), c = await working(db);
  await askPerson(db, bot, c.id, [steps]);
  await sweepUnasked(db); assert.equal((await getCard(db, c.id)).lane, "progress");
  later(d);
  assert.deepEqual(await queue(db), [steps.text]);
  await sweepUnasked(db); assert.equal((await getCard(db, c.id)).lane, "needs");
});

test("with no browser session around, the person gets it at once", async () => {
  const { db } = fresh({ seen: "-3 hours" }), c = await working(db);
  const r = await askPerson(db, bot, c.id, [steps]);
  assert.equal(r.browser_first, undefined); assert.deepEqual(await queue(db), [steps.text]); assert.equal((await getCard(db, c.id)).lane, "needs");
});

test("the browser session finishes it all: nothing reaches the person and the asker hears", async () => {
  const { d, db } = fresh(), c = await working(db), r = await askPerson(db, bot, c.id, [steps]);
  await withdrawAsk(db, web, r.asks[0].id, { reason: "Done in the browser: the record is saved.", next: "Carry on with the setup." });
  assert.deepEqual(await queue(db), []); assert.match(lines(d, "Builder")[0], /the record is saved/);
  assert.deepEqual([(await getCard(db, c.id)).lane, (await getCard(db, c.id)).action], ["progress", "Carry on with the setup."]);
});

test("other asks on the card still reach the person, and answering them leaves the held one held", async () => {
  const { db } = fresh(), c = await working(db);
  await askPerson(db, bot, c.id, [own, steps]);
  assert.deepEqual(await queue(db), [own.text]); assert.equal((await getCard(db, c.id)).lane, "needs");
  await answerAsk(db, person, (await listAsks(db))[0].id, { done: true });
  const back = await getCard(db, c.id);
  assert.equal(back.lane, "queued"); assert.match(back.action, /Cowork-Web does the browser steps first/); assert.deepEqual(await queue(db), []);
});

test("a correction keeps the time it had, and one the person already saw is not held", async () => {
  const { d, db } = fresh(), c = await working(db), r = await askPerson(db, bot, c.id, [steps]);
  const at = r.browser_first[0].until, fixed = { ...steps, how: steps.how + "\n4. Save it." };
  assert.equal((await askPerson(db, bot, c.id, [fixed], { replaces: [r.asks[0].id] })).browser_first[0].until, at);
  later(d);
  await askPerson(db, bot, c.id, [steps], { replaces: [r.asks[0].id] });
  assert.deepEqual(await queue(db), [steps.text]);
  // "Only the person can do this": it leaves the browser session at once.
  const { db: b } = fresh(), k = await working(b), x = await askPerson(b, bot, k.id, [steps]);
  await askPerson(b, bot, k.id, [{ ...steps, browser: false }], { replaces: [x.asks[0].id] });
  assert.deepEqual(await queue(b), [steps.text]);
});

test("the browser session's own asks, a person's own move, and an override", async () => {
  const { db } = fresh();
  const a = await working(db); await askPerson(db, web, a.id, [steps]); assert.equal((await queue(db)).length, 1);
  const b = await working(db); await askPerson(db, bot, b.id, [{ ...steps, browser: false }]); assert.equal((await queue(db)).length, 2);
  const c = await working(db); await askPerson(db, bot, c.id, [{ ...own, browser: true }]); assert.equal((await queue(db)).length, 2);
  await updateCard(db, person, c.id, (await getCard(db, c.id)).version, { lane: "needs" });
  assert.equal((await queue(db)).length, 3);
});

test("a session that only does browser work comes before one with other jobs", async () => {
  const { d, db } = fresh(); roles(d, "Marketer", ["Marketing", "Browser work"], "-1 minutes");
  assert.equal(await browserAgent(db), "Cowork-Web");
  roles(d, "Cowork-Web", ["Browser work"], "-3 hours"); assert.equal(await browserAgent(db), "Marketer");
  roles(d, "Marketer", ["Marketing"]); assert.equal(await browserAgent(db), null);
});

test("which steps are browser steps", () => {
  const is = (text, how) => inBrowser({ kind: "action", text, how });
  assert.ok(is("Add three users with a basic licence", "1. Sign in to the Microsoft 365 admin center.\n2. Add a user."));
  assert.ok(is("Register the company for list access", "1. Go to https://register.example.gov"));
  assert.ok(!is("Review the ten new sample sites", "Open these: https://app.example.com/sites"));
  assert.ok(!is("Save the key on the server", "1. Open a terminal.\n2. Run npx wrangler secret put KEY --name app.example.com"));
  assert.ok(!is("Add the two answers to this card", "Mail sam@example.com if unsure."));
  assert.ok(!inBrowser({ kind: "approval", text: "Add a user", how: "https://admin.example.com" }));
});

// The usage review of 25 Dec 2026: two asks had waited 10 and 19 days, and a refused ask left no trace.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, getCard, updateCard } from "../src/cards.js";
import { askPerson, listAsks } from "../src/asks.js";
import { sweepOldAsks, renewAsk, OLD_DAYS, EXPIRE_DAYS } from "../src/oldasks.js";
import { askRefusals, recentErrors } from "../src/errors.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const bot = { name: "sam via Claude", kind: "assistant", agent: "Writer" };
const chore = { kind: "action", text: "Run the migration", how: "1. Open the console.\n2. Run it.", then: "The release goes ahead." };
async function seeded() {
  const { d, env } = world(); seedAgents(d, ["Writer"]);
  const db = tenantDb(env.DB, "northwind");
  const c = await createCard(db, bot, { title: "Release", owner: "Writer" }, { rules: false });
  const { asks: [x] } = await askPerson(db, bot, c.id, [chore]);
  // The sweep's own lines are written at the real time, so days pass by moving everything back,
  // a minute more than asked so a second ticking over between two steps never decides a test.
  const pass = (days) => { for (const [t, cols] of [["asks", ["asked_at", "edited_at", "renewed_at"]], ["card_log", ["at"]]]) for (const k of cols) d.prepare(`UPDATE ${t} SET ${k} = datetime(${k}, ?) WHERE ${k} IS NOT NULL`).run(`-${days * 1440 + 1} minutes`); };
  return { d, db, c, x, pass };
}
const did = async (db) => (await sweepOldAsks(db)).map((r) => [r.did, r.to]);

test("an ask is asked about daily from day 3, then leaves the queue, and its card goes back to work", async () => {
  const { db, c, x, pass } = await seeded();
  pass(OLD_DAYS - 0.1); assert.deepEqual(await did(db), [], "asked about too early");
  pass(0.2); assert.deepEqual(await did(db), [["ask", "Writer"]]);
  assert.deepEqual(await did(db), [], "asked twice in a day");
  pass(1); assert.deepEqual(await did(db), [["ask", "Writer"]]);
  pass(EXPIRE_DAYS - 1); assert.deepEqual(await did(db), [["expire", "Writer"]]);
  assert.equal((await listAsks(db)).length, 0);
  const card = await getCard(db, c.id);
  assert.notEqual(card.lane, "needs");
  assert.match(card.action, /"Run the migration" expired\. Ask again/);
  assert.ok(card.log.some((l) => l.to === "Writer" && /^Expired: "Run the migration"/.test(l.text)), "the agent that asked never hears");
});

test("a renewed or corrected ask starts its days again", async () => {
  const { db, c, x, pass } = await seeded();
  pass(OLD_DAYS + 0.1); await did(db);
  await assert.rejects(renewAsk(db, bot, x.id, "yes"), (e) => e.status === 400);
  await renewAsk(db, bot, x.id, "The release still waits on this.");
  pass(EXPIRE_DAYS); assert.deepEqual(await did(db), []);
  pass(OLD_DAYS - EXPIRE_DAYS + 0.1); assert.deepEqual(await did(db), [["ask", "Writer"]]);
  await askPerson(db, bot, c.id, [{ ...chore, text: "Run the migration on staging" }], { replaces: [x.id] });
  pass(EXPIRE_DAYS); assert.deepEqual(await did(db), []);
});

test("a card the person put aside is left alone", async () => {
  const { d, db, c, pass } = await seeded();
  d.prepare("UPDATE cards SET lane = 'pending' WHERE id = ?").run(c.id);
  pass(30); assert.deepEqual(await did(db), []);
});

test("a refused ask is counted by its rule, never with its words, and comes back with a draft", async () => {
  const { db, c } = await seeded();
  const wall = { ...chore, how: "Open the Zebra console. Press Run. Wait for the green tick." };
  for (let i = 0; i < 2; i++) await assert.rejects(askPerson(db, bot, c.id, [wall]), (e) => e.status === 400 && e.message.endsWith("\n1. Open the Zebra console.\n2. Press Run.\n3. Wait for the green tick."));
  await assert.rejects(askPerson(db, bot, c.id, [{ ...chore, text: "Choose the Zebra price" }]), (e) => /"kind":"decision"/.test(e.message));
  const n = await askRefusals(db);
  assert.deepEqual(n.map((r) => r.times), [2, 1]);
  assert.match(n[0].why, /^how is one paragraph/);
  assert.doesNotMatch(JSON.stringify(n), /Zebra/);
  assert.deepEqual(await recentErrors(db), [], "a refused ask reads as an error of the Brain's");
});

// The usage review of 25 Dec 2026: all 8 "Changes" answers came with no words, and people ask for a standing rule in
// an answer. An option that says "not these" needs words, and an answer can be kept as a rule.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { askPerson, answerAsk, CHANGE } from "../src/asks.js";
import { recall } from "../src/knowledge.js";
import { BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const person = { name: "sam@example.com", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant", agent: "Writer" };
const flyer = { kind: "decision", text: "When should the office close for the holiday?", because: "Most clients are away.", then: "Writer tells the clients.",
  options: [{ label: "Friday at noon", means: "Closed from Friday noon." }, { label: "Changes", means: "Say what to change first." }] };
const chore = { kind: "action", text: "Run the migration", how: "1. Run it.\n2. Say when it is done.", then: "The release goes ahead." };

async function seeded() {
  const { d, env } = world(); seedAgents(d, ["Writer"]);
  const db = tenantDb(env.DB, "northwind");
  const c = await createCard(db, bot, { title: "Holiday hours", owner: "Writer" }, { rules: false });
  const { asks } = await askPerson(db, bot, c.id, [flyer, chore]);
  return { db, c, asks };
}
const state = async (db, a) => (await db.first("SELECT state FROM asks WHERE tenant_id = ?1 AND id = ?2", a.id)).state;

test("Changes with no words is refused and stays open; with words it is answered", async () => {
  const { db, asks: [a] } = await seeded();
  await assert.rejects(answerAsk(db, person, a.id, { choice: 1 }), (e) => e.status === 400 && /needs a few words/.test(e.message));
  assert.equal(await state(db, a), "open");
  const r = await answerAsk(db, person, a.id, { choice: 1, note: "Close on Thursday instead" });
  assert.deepEqual([r.ask.answer, r.ask.note], ["Changes", "Close on Thursday instead"]);
});

test("only an option that says not these needs words, and the page uses the same test", () => {
  for (const l of ["Changes", "Change the format", "Different tips", "Something else", "Neither"]) assert.ok(CHANGE.test(l), l);
  for (const l of ["Friday at noon", "Change nothing", "Approve revised set", "No", "Exchange it"]) assert.ok(!CHANGE.test(l), l);
  assert.ok(BOARD_JS.includes("const CHANGE = " + CHANGE + ";"), "the page and the server disagree on which options need words");
});

test("an answer kept as a rule is one every assistant reads, tied to its card", async () => {
  const { db, c, asks: [, b] } = await seeded();
  await answerAsk(db, person, b.id, { done: true, note: "Never run one on a Friday", rule: "Never run a migration on a Friday" });
  const [k] = await recall(db, { kind: "rule" });
  assert.deepEqual([k.text, k.question, k.source_card_id, k.created_by_kind], ["Never run a migration on a Friday", "Run the migration", c.id, "person"]);
});

test("a rule that cannot be kept leaves the ask open", async () => {
  const { db, asks: [, b] } = await seeded();
  await assert.rejects(answerAsk(db, person, b.id, { done: true, rule: "no" }), (e) => e.status === 400);
  assert.equal(await state(db, b), "open");
  assert.equal((await recall(db, { kind: "rule" })).length, 0);
});

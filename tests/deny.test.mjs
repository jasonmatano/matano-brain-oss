// P128 (card 9fb04b4f, review item 3): approval asks answer with Approve and Deny, Sam's words. The stored answer
// stays "Declined", which agents already read.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { askPerson, answerAsk } from "../src/asks.js";
import { world, seedAgents } from "./helpers/d1.mjs";

test("an approval ask's buttons say Approve and Deny", () => {
  assert.match(BOARD_JS, /text: "Deny", title: "Say no, and why\. The agent that asked fixes that and asks again\.", onclick: \(\) => \{\s+if \(!note\.value\.trim\(\)\) return needWords\([^\n]+\);\s+answer\(\{ approve: false \}, no\);/);
  assert.doesNotMatch(BOARD_JS, /text: "Decline"/);
});

// Card 40cee079 (the owner, 26 Dec 2026): a no needs its reason, so it can be fixed and approved.
const person = { name: "sam@example.com", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant", agent: "Builder" };
async function asked() {
  const { d, env } = world(); seedAgents(d, ["Builder"]);
  const db = tenantDb(env.DB, "northwind");
  const c = await createCard(db, bot, { title: "Call script", owner: "Builder" }, { rules: false });
  const { asks } = await askPerson(db, bot, c.id, [{ kind: "approval", text: "Approve the new call script", how: "The title changes. No cost.", then: "I publish it." }]);
  return { db, id: asks[0].id };
}

test("a denied approval without a reason is refused and stays open", async () => {
  const { db, id } = await asked();
  for (const note of [undefined, "", "   "]) await assert.rejects(answerAsk(db, person, id, { approve: false, note }), (e) => e.status === 400 && /reason/.test(e.message));
  assert.equal((await db.first("SELECT state FROM asks WHERE tenant_id = ?1 AND id = ?2", id)).state, "open");
});

test("the reason goes back to the asker, with what to do next", async () => {
  const { db, id } = await asked();
  const { card } = await answerAsk(db, person, id, { approve: false, note: "Keep the old title." });
  assert.equal(card.lane, "queued");
  assert.match(card.action, /do not go ahead[^]*ask again[^]*Answer: Declined\. Keep the old title\./);
});

test("an approval still needs no words", async () => {
  const { db, id } = await asked();
  const { ask } = await answerAsk(db, person, id, { approve: true });
  assert.equal(ask.answer, "Approved");
});

test("Deny on the board's line opens a box for the reason, and an empty box sends nothing", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function denyHere"), BOARD_JS.indexOf("async function answerRow"));
  assert.match(fn, /if \(!why\.value\.trim\(\)\) \{[^\n]+return why\.focus\(\); \}\s+answerRow\(x, \{ approve: false, note: why\.value\.trim\(\) \}, send\)/);
  assert.equal(BOARD_JS.split("approve: false }, no)").length, 2, "only the ask's own page, behind its check");
});

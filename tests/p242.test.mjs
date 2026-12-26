// P242 (Sam, 17 Dec 2026, card 825f425b, on ask a2382550): "With the new approve button for a lot of these, we
// should be able to also hit deny. Make sure that any notes that I put in the steps where it says 'done with notes'
// get sent back as the denial reason. That should be the standard for these types of cards. It should be approve or
// deny, and then my comments on the notes."
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { askPerson, answerAsk } from "../src/asks.js";
import { BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const person = { name: "sam@example.com", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant", agent: "SpecSite" };
const review = { kind: "action", text: "Review the Lark Events site on the CRM Sites screen, then press Approve or Send back.",
  how: "1. Open the business on the Sites screen.\n2. Press Approve, or Send back with what to change.", then: "SpecSite starts its outreach or rebuilds it." };
const chore = { kind: "action", text: "Run the migration on staging", how: "1. Run it.\n2. Say when it is done.", then: "The release goes ahead." };

async function seeded() {
  const { d, env } = world(); seedAgents(d, ["SpecSite"]);
  const db = tenantDb(env.DB, "northwind");
  const c = await createCard(db, bot, { title: "Spec site run", owner: "SpecSite" }, { rules: false });
  const { asks } = await askPerson(db, bot, c.id, [review, chore]);
  return { d, db, c, asks };
}

test("a review can be denied, and the reason goes to the agent that asked", async () => {
  const { d, db, c, asks: [rv] } = await seeded();
  await answerAsk(db, person, rv.id, { approve: false, note: "Step notes. Step 1: the gallery credits are missing." });
  const row = await db.first("SELECT state, answer, note FROM asks WHERE tenant_id = ?1 AND id = ?2", rv.id);
  assert.deepEqual([row.state, row.answer, row.note], ["answered", "Denied", "Step notes. Step 1: the gallery credits are missing."]);
  const line = d.prepare("SELECT text, kind, to_agent FROM card_log WHERE tenant_id = 'northwind' AND card_id = ? ORDER BY id DESC LIMIT 1").get(c.id);
  assert.match(line.text, /Answer: Denied\. Step notes\. Step 1: the gallery credits are missing\./);
  assert.equal(line.kind, "instruction");
  assert.equal(line.to_agent, "SpecSite", "the reason reaches the agent that asked");
});

test("a denial needs a reason, and only a review can be denied", async () => {
  const { db, asks: [rv, ch] } = await seeded();
  await assert.rejects(answerAsk(db, person, rv.id, { approve: false }), (e) => e.status === 400 && /reason/.test(e.message));
  await assert.rejects(answerAsk(db, person, ch.id, { approve: false, note: "no" }), (e) => e.status === 400);
  assert.equal((await db.first("SELECT state FROM asks WHERE tenant_id = ?1 AND id = ?2", rv.id)).state, "open");
});

test("a review ends with Approve and Deny, and Deny sends the step notes and the comment as the reason", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function askNode("), BOARD_JS.indexOf("function sendBack("));
  assert.match(fn, /text: "Deny", title: "Deny this one\./);
  assert.match(fn, /answer\(\{ approve: false, results: results\(\) \}, deny\)/);
  // With nothing written on the steps or in the box, Deny asks for a reason instead of sending a bare no.
  assert.match(fn, /if \(!results\(\) && !note\.value\.trim\(\)\)/);
  new Function(BOARD_JS);
});

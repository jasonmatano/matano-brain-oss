// A person's same words on the same card are taken once in ten minutes, and
// nobody writes more than LINES_PER_MINUTE lines a minute. On 10 November 2026
// a card page re-sent one answer about once a second, and every copy woke the
// agents and took a card version.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, addNote, getCard, LINES_PER_MINUTE } from "../src/cards.js";
import { askPerson, answerAsk } from "../src/asks.js";
import { BOARD_JS } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

const fresh = () => { const { d, env } = world(); return { d, db: tenantDb(env.DB, "northwind") }; };
const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
const is = (status, re) => (e) => e.status === status && (!re || re.test(e.message));
const lines = async (db, id) => (await getCard(db, id)).log.length;

test("the same answer from the same person on the same card is refused within ten minutes, and the refusal is on record", async () => {
  const { d, db } = fresh();
  const c = await createCard(db, "sam", { title: "Resend key" });
  await addNote(db, person, c.id, "Shouldnt we add the resend key to wrangler?", { kind: "instruction" });
  await assert.rejects(addNote(db, person, c.id, "Shouldnt we add the resend key to wrangler?", { kind: "instruction" }), is(409, /already sent/));
  assert.equal(await lines(db, c.id), 1);
  assert.deepEqual(d.prepare("SELECT state, why FROM events WHERE kind = 'note' ORDER BY id").all().map((r) => [r.state, r.why]), [["done", null], ["refused", "repeat"]]);
});

test("different words, another card, a note against an instruction, an assistant, or an older line are all taken", async () => {
  const { d, db } = fresh();
  const a = await createCard(db, "sam", { title: "A" }), b = await createCard(db, "sam", { title: "B" });
  await addNote(db, person, a.id, "Yes", { kind: "instruction" });
  await addNote(db, person, a.id, "Yes, and ship it", { kind: "instruction" });
  await addNote(db, person, b.id, "Yes", { kind: "instruction" });
  await addNote(db, person, a.id, "Yes", { kind: "note" });
  await addNote(db, bot, a.id, "Checked.");
  await addNote(db, bot, a.id, "Checked.");
  // Eleven minutes ago is outside the window.
  d.prepare("UPDATE card_log SET at = datetime('now', '-11 minutes') WHERE text = 'Yes, and ship it'").run();
  await addNote(db, person, a.id, "Yes, and ship it", { kind: "instruction" });
  assert.equal(await lines(db, a.id), 6);
});

test("an imported line carries its own time and is never refused as a repeat", async () => {
  const { db } = fresh();
  const c = await createCard(db, "sam", { title: "Imported" });
  await addNote(db, person, c.id, "Done", { at: "2026-10-01 10:00:00" });
  await addNote(db, person, c.id, "Done", { at: "2026-10-01 10:05:00" });
  assert.equal(await lines(db, c.id), 2);
});

test(`nobody writes more than ${LINES_PER_MINUTE} lines a minute`, async () => {
  const { d, db } = fresh();
  const c = await createCard(db, "sam", { title: "Flood" });
  for (let i = 0; i < LINES_PER_MINUTE; i++) await addNote(db, bot, c.id, "Line " + i);
  await assert.rejects(addNote(db, bot, c.id, "One more"), is(429));
  await addNote(db, { name: "codex", kind: "assistant" }, c.id, "Somebody else is not held back.");
  assert.equal(d.prepare("SELECT COUNT(*) n FROM events WHERE kind = 'note' AND state = 'refused' AND why = 'rate limit'").get().n, 1);
});

test("two asks with the same words are both answered: an answer is guarded by the ask, not by its words", async () => {
  const { db } = fresh();
  const c = await createCard(db, "sam", { title: "Steps", owner: "sam via Claude" });
  const step = { kind: "action", text: "Add the key on the Worker", then: "The engineer deploys.", how: "Open the dashboard." };
  const { asks: [one, two] } = await askPerson(db, bot, c.id, [step, { ...step, how: "Open the dashboard and save." }]);
  await answerAsk(db, person, one.id, { done: true });
  await answerAsk(db, person, two.id, { done: true });
});

test("the reply box does not hide the page's go(path): handing a card back opens the next card instead of sending again", () => {
  const box = BOARD_JS.slice(BOARD_JS.indexOf("function replyBox()"), BOARD_JS.indexOf("function sendTo("));
  assert.ok(box.length > 100, "replyBox was not found");
  assert.doesNotMatch(box, /\b(const|let|var|function)\s+go\b/, "a local go in replyBox hides the navigation go(path)");
  assert.match(box, /return go\(next \?/, "handing back no longer opens the next card");
});

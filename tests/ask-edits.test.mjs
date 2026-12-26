// The usage review of 25 Dec 2026: 46% of asks were withdrawn and asked again, one card carried 415 of them, and a
// question sent back was answered only in the card's log. A corrected ask now changes in place, with what was said
// under it, and an answer counts only for the version the person had on the screen.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, addNote, getCard, updateCard } from "../src/cards.js";
import { askPerson, answerAsk, listAsks } from "../src/asks.js";
import { BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const person = { name: "sam@example.com", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant", agent: "Writer" };
const chore = { kind: "action", text: "Run the migration", how: "1. Open the console.\n2. Run it.", then: "The release goes ahead." };
const pay = { kind: "approval", text: "Approve the $10 plan", how: "It costs $10 a month.", then: "Writer signs up." };
const back = (x, words) => `Sent back: Question. About '${x.text}': ${words}`;

async function seeded(asks) {
  const { d, env } = world(); seedAgents(d, ["Writer"]);
  const db = tenantDb(env.DB, "northwind");
  const c = await createCard(db, bot, { title: "Release", owner: "Writer" }, { rules: false });
  const r = await askPerson(db, bot, c.id, asks);
  return { d, db, c, asks: r.asks };
}
async function sendBack(db, c, x, words) {
  await addNote(db, person, c.id, back(x, words), { kind: "instruction", to: "Writer" });
  const now = await getCard(db, c.id);
  await updateCard(db, person, c.id, now.version, { lane: "progress", owner: "Writer", action: "Answer it" });
}

test("a corrected ask keeps its id and its done steps, and shows the question with the reply", async () => {
  const { db, c, asks: [x] } = await seeded([chore]);
  await addNote(db, person, c.id, `Done: step 1 of 2 (ask ${x.id.slice(0, 8)}): Open the console.`, { kind: "instruction" });
  await sendBack(db, c, x, "Which console?");
  assert.equal((await listAsks(db)).length, 0, "it is with the assistant meanwhile");
  const r = await askPerson(db, bot, c.id, [{ ...chore, how: "1. Open the console.\n2. Press Run on the staging page." }], { replaces: [x.id], reply: "The staging one. Step 2 now says so." });
  assert.equal(r.asks[0].id, x.id);
  const [now] = await listAsks(db);
  assert.deepEqual(now.thread.map((t) => [t.from, t.text]), [["person", "Question: Which console?"], ["Writer", "The staging one. Step 2 now says so."]]);
  assert.deepEqual(now.done_steps.map(([s]) => s), ["Open the console."]);
  assert.match(now.how, /staging page/);
});

test("an answer given on the card shows under the ask when it comes back", async () => {
  const { db, c, asks: [x] } = await seeded([chore]);
  await sendBack(db, c, x, "Is it safe?");
  await addNote(db, bot, c.id, "Yes: it can be undone for 30 days.");
  const now = await getCard(db, c.id);
  await updateCard(db, bot, c.id, now.version, { lane: "needs" });
  const [a] = await listAsks(db);
  assert.deepEqual(a.thread.map((t) => [t.from, t.text]), [["person", "Question: Is it safe?"], ["Writer", "Yes: it can be undone for 30 days."]]);
});

test("Approve on a page opened before the correction approves nothing", async () => {
  const { db, c, asks: [x] } = await seeded([pay]);
  await askPerson(db, bot, c.id, [{ ...pay, text: "Approve the $900 plan", how: "It costs $900 a month." }], { replaces: [x.id] });
  await assert.rejects(answerAsk(db, person, x.id, { approve: true }), (e) => e.status === 409 && /corrected after you opened it/.test(e.message));
  const [now] = await listAsks(db);
  assert.equal(now.state, "open");
  const r = await answerAsk(db, person, x.id, { approve: true, seen: now.edited_at });
  assert.deepEqual([r.ask.text, r.ask.answer], ["Approve the $900 plan", "Approved"]);
  // Both ways the page answers say which version they showed.
  assert.equal((BOARD_JS.match(/seen: x\.edited_at|body\.seen = x\.edited_at/g) || []).length, BOARD_JS.split('+ "/answer", {').length - 1);
});

test("an ask answered while it is being corrected keeps the answer", async () => {
  const { d, db, c, asks: [x] } = await seeded([pay]);
  d.exec("CREATE TRIGGER quick AFTER INSERT ON events WHEN NEW.changes_json LIKE '%corrects%' BEGIN UPDATE asks SET state = 'answered', answer = 'Declined'; END");
  await assert.rejects(askPerson(db, bot, c.id, [{ ...pay, text: "Approve the $900 plan" }], { replaces: [x.id] }), (e) => e.status === 409);
  const row = await db.first("SELECT text, answer FROM asks WHERE tenant_id = ?1 AND id = ?2", x.id);
  assert.deepEqual([row.text, row.answer], [pay.text, "Declined"]);
});

test("a card holds at most 7 open asks, and correcting one is not one more", async () => {
  const many = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ ...chore, text: `Run migration number ${from + i}` }));
  const { db, c, asks } = await seeded(many(7));
  await assert.rejects(askPerson(db, bot, c.id, many(1, 20)), (e) => e.status === 409 && /8 asks open/.test(e.message));
  await askPerson(db, bot, c.id, many(1, 30), { replaces: [asks[0].id] });
  assert.equal((await listAsks(db)).length, 7);
});

test("a sent-back ask stays with its owner while the card's other asks keep the card in Needs you", async () => {
  // 25 Dec (card 27f553b8): a comment sent back on one ask of a card with several came back 18 seconds later with no
  // answer, because the card's other asks moved the card back to Needs you.
  const { d, db, c, asks: [x, y] } = await seeded([chore, pay]);
  await sendBack(db, c, x, "Use the other console.");
  const { sweepUnasked } = await import("../src/unasked.js");
  await sweepUnasked(db);
  let card = await getCard(db, c.id);
  assert.equal(card.lane, "needs", "the other ask is still the person's");
  assert.match(card.log.filter((l) => l.actor === "Brain").pop().text, /Still with Writer: an ask the person sent back/);
  assert.deepEqual((await listAsks(db)).map((a) => a.id), [y.id], "the Brain's move brought it back unanswered");
  // The owner files something else on the card without answering: still away, and it is told so.
  const more = await askPerson(db, bot, c.id, [{ kind: "decision", text: "Which day should it run?", because: "Sunday is quiet.", then: "It runs that day.", options: [{ label: "Sunday", means: "It runs on Sunday." }, { label: "Monday", means: "It runs on Monday." }] }]);
  assert.deepEqual(more.sent_back.map((a) => [a.id, a.said]), [[x.id, "Question: Use the other console."]]);
  assert.ok(!(more.still_open || []).some((a) => a.id === x.id));
  assert.ok(!(await listAsks(db)).some((a) => a.id === x.id), "a new ask brought it back unanswered");
  assert.match((await getCard(db, c.id)).action, /Sent back by the person.*Use the other console\./);
  // Every other ask answered: the card goes to its owner, not to an empty Needs you.
  await answerAsk(db, person, y.id, { approve: true });
  const r = await answerAsk(db, person, more.asks[0].id, { choice: 0 });
  assert.equal(r.open_on_card, 0);
  assert.deepEqual([r.card.lane, r.card.owner], ["queued", "Writer"], "back with its owner, as after any last answer");
  assert.match(r.card.action, /^Sent back by the person.*Use the other console\./);
  // Nobody answers for 12 hours: it comes back, and still says so once the Brain has moved the card.
  d.prepare("UPDATE asks SET asked_at = datetime('now', '-14 hours')").run();
  d.prepare("UPDATE card_log SET at = datetime('now', '-13 hours') WHERE text LIKE 'Sent back:%'").run();
  await sweepUnasked(db);
  assert.equal((await getCard(db, c.id)).lane, "needs");
  assert.ok((await listAsks(db))[0].sent_back_at, "it came back without saying it was never answered");
});

test("the owner gives a sent-back ask back by moving the card to Needs you, even when it is already there", async () => {
  const { db, c, asks: [x, y] } = await seeded([chore, pay]);
  await sendBack(db, c, x, "Is it safe?");
  const { sweepUnasked } = await import("../src/unasked.js");
  await sweepUnasked(db);
  await addNote(db, bot, c.id, "Yes: it can be undone for 30 days.");
  await updateCard(db, bot, c.id, (await getCard(db, c.id)).version, { lane: "needs" });
  const got = (await listAsks(db)).find((a) => a.id === x.id);
  assert.equal(got.thread.at(-1).text, "Yes: it can be undone for 30 days.");
  assert.ok(!got.sent_back_at);
  // Sent back again: away again.
  await sendBack(db, c, x, "Still not clear.");
  assert.deepEqual((await listAsks(db)).map((a) => a.id), [y.id]);
});

test("the update leaves asks already in front of the person there, and one sent back on a Working card with its owner", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../migrations/0044_ask_returned.sql", import.meta.url), "utf8");
  const { d, db, c, asks: [x] } = await seeded([chore]);
  await sendBack(db, c, x, "Which console?");
  const fill = sql.slice(sql.indexOf("UPDATE asks"));
  d.exec(fill);
  assert.equal((await listAsks(db)).length, 0, "still with its owner");
  d.prepare("UPDATE cards SET lane = 'needs' WHERE id = ?").run(c.id);
  d.exec(fill);
  assert.deepEqual((await listAsks(db)).map((a) => a.id), [x.id]);
});

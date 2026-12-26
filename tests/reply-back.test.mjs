// 26 Dec (card 8a6c01ac): the owner typed an answer in the card's reply box and pressed Done, hand it back. The words
// reached the agent, but the ask stayed in their queue and pulled the card back 30 seconds later.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";
import { tenantDb } from "../src/db.js";
import { createCard, addNote, getCard, updateCard } from "../src/cards.js";
import { askPerson, cardAsks, listAsks, withdrawAsk } from "../src/asks.js";
import { sweepUnasked } from "../src/unasked.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const person = { name: "sam@example.com", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant", agent: "Writer" };
const pick = { kind: "decision", text: "How should Sam's class run?", because: "It is short.", then: "The outline follows.", options: [{ label: "Live", means: "You teach it." }, { label: "Recorded", means: "They watch it." }] };
const pay = { kind: "approval", text: "Approve the $10 plan", how: "It costs $10 a month.", then: "Writer signs up." };

// The reply box itself, from the page's own script, pressing its real button against the real server code.
const cut = (a, b) => BOARD_JS.slice(BOARD_JS.indexOf(a), BOARD_JS.indexOf(b));
// A card as GET /api/cards/<id> answers it: with its asks.
const shown = async (db, id) => ({ ...(await getCard(db, id)), asks: await cardAsks(db, id) });
async function press(db, id, words, { files = [], button = "submit" } = {}) {
  const toasts = [], made = [];
  const el = (tag, attrs = {}, ...kids) => { const n = { tag, attrs, value: "", on: {}, addEventListener(t, f) { this.on[t] = f; }, focus() {}, blur() {} }; made.push(n); return n; };
  const api = async (url, o) => {
    if (!o) return { ok: true, data: { card: await shown(db, id) } };
    const { text, ...rest } = o.body; delete rest.files;
    await addNote(db, person, id, text, rest); return { ok: true, data: {} };
  };
  const change = async (cid, version, patch) => ({ card: await updateCard(db, person, cid, version, patch) });
  const env = { el, api, change, toast: (t) => toasts.push(t), current: await shown(db, id), picker: () => ({ paste() {}, count: () => files.length, take: () => files }), uploadAll: async () => [], nextMine: () => null, go() {}, openPage() {} };
  const names = Object.keys(env);
  const box = new Function(...names, `${BOARD_JS.match(/^const when = .*$/m)[0]}\n${cut("const frontAsks", "// One way to talk back")}\nreturn replyBox();`)(...names.map((k) => env[k]));
  made.find((n) => n.tag === "textarea").value = words;
  if (button === "submit") box.on.submit({ preventDefault() {} }); else made.find((n) => n.attrs.text === button).on.click();
  for (let i = 0; i < 50 && !toasts.length; i++) await new Promise((r) => setTimeout(r, 5));
  return toasts;
}
async function seeded(asks) {
  const { d, env } = world(); seedAgents(d, ["Writer"]);
  const db = tenantDb(env.DB, "northwind");
  const c = await createCard(db, bot, { title: "Class", owner: "Writer" }, { rules: false });
  return { db, c, asks: (await askPerson(db, bot, c.id, asks)).asks };
}

test("a reply that hands the card back takes its ask out of the queue, and the card stays with its owner", async () => {
  const { db, c, asks: [x] } = await seeded([pick]);
  await press(db, c.id, "Two recordings, with live questions.");
  assert.deepEqual(await listAsks(db), [], "the ask is still in the person's queue");
  await sweepUnasked(db);
  const card = await getCard(db, c.id);
  assert.deepEqual([card.lane, card.owner], ["queued", "Writer"], "the board pulled it back");
  assert.match(card.action, /^The person answered: Two recordings, with live questions\.\nDo what it says now\./);
  const line = card.log.find((l) => l.kind === "instruction");
  assert.match(line.text, /^Sent back: About 'How should Sam's class run\?': Two recordings, with live questions\.$/);
  await withdrawAsk(db, bot, x.id, { reason: "Answered in the reply box.", next: "Write the two outlines." });
  assert.equal((await getCard(db, c.id)).action, "Write the two outlines.");
});

test("with several asks open the reply covers each of them, and each keeps the words", async () => {
  const { db, c } = await seeded([pick, pay]);
  await press(db, c.id, "Not this month.\nAsk me in January.");
  assert.deepEqual(await listAsks(db), []);
  await sweepUnasked(db);
  assert.equal((await getCard(db, c.id)).lane, "queued");
  const more = await askPerson(db, bot, c.id, [{ kind: "action", text: "Record the opening line", how: "1. Record it.", then: "Writer cuts it in." }]);
  assert.deepEqual(more.sent_back.map((a) => a.said), ["Not this month.\nAsk me in January.", "Not this month.\nAsk me in January."]);
});

test("Done with nothing typed hands it back too, and Send, keep it with me leaves the ask in the queue", async () => {
  const one = await seeded([pick]);
  await press(one.db, one.c.id, "");
  assert.deepEqual(await listAsks(one.db), []);
  const two = await seeded([pick]);
  await press(two.db, two.c.id, "Thinking about it.", { button: "Send, keep it with me" });
  assert.deepEqual((await listAsks(two.db)).map((a) => a.id), [two.asks[0].id]);
  assert.equal((await getCard(two.db, two.c.id)).lane, "needs");
});

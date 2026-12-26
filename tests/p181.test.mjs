// P181 (card 6929dee4, plan in log 18183): the Brain learns how Sam sorts what he types.
// 1. Every answer to a "this reads like..." prompt is kept: the guess, the kind picked, kept or swapped, the trigger
//    word and the words. Kept in an append only table; nothing updates or deletes a line.
// 2. Per trigger word: once Sam usually keeps his own kind, the box stops asking; once he usually swaps, it picks the
//    guess for him. Fewer than 3 answers, or a mix, and it still asks.
// 3. Coordinators learn too: check_in's to_sort shows, on a capture card, the kinds people chose before for its words.
// 4. The Library page lists what the Brain has learned, with a reset per word. A reset is a line too, not a delete.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { putAgent, checkIn } from "../src/work.js";
import { fileCapture, sortCapture } from "../src/capture.js";
import { recordChoice, learned, resetWord } from "../src/learn.js";
import { triggerOf } from "../src/guess.js";
import { BOARD_JS } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" };
const lead = { name: "sam via Claude", kind: "assistant", agent: "Main" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("function " + name + "(")); return s.slice(0, s.indexOf("\n}\n") + 2); };
const fresh = async () => {
  const { d, env } = world();
  const db = tenantDb(env.DB, "northwind");
  await putAgent(db, person, { name: "Main", provider: "claude", roles: ["Coordinator"] });
  return { d, env, db };
};
const rule = async (db, word) => (await learned(db)).find((w) => w.word === word)?.rule;

test("the trigger word is the one the page asks about, a problem word first", () => {
  assert.deepEqual(triggerOf("What if the report is broken?"), { guess: "problem", word: "broken" });
  assert.deepEqual(triggerOf("It would be nice to have a dark theme"), { guess: "idea", word: "would be nice" });
  assert.deepEqual(triggerOf("The Send to box doesn’t work"), { guess: "problem", word: "doesn't work" });
  assert.equal(triggerOf("Call Robin about the proposal"), null);
  const guess = new Function(fn("guessKind") + "\nreturn guessKind;")();
  const word = new Function(fn("triggerWord") + "\nreturn triggerWord;")();
  assert.equal(guess("Hub is broken"), "problem");
  assert.equal(word("We should track the printer toner; it is missing"), "missing");
});

test("every answer is kept with its word, and kept or swapped is worked out from the kind picked", async () => {
  const { d, db } = await fresh();
  const a = await recordChoice(db, person, { text: "The idea board is missing a filter", chosen: "idea" });
  assert.deepEqual([a.word, a.guess, a.chosen, a.kept], ["missing", "problem", "idea", true]);
  const b = await recordChoice(db, person, { text: "The export is missing a column", chosen: "issue" });
  assert.equal(b.kept, false);
  await assert.rejects(recordChoice(db, person, { text: "Call Robin", chosen: "idea" }), is(400, /word/));
  await assert.rejects(recordChoice(db, person, { text: "It is broken", chosen: "chore" }), is(400, /kind/));
  const ev = d.prepare("SELECT kind, state FROM events WHERE subject LIKE 'learn:%'").all();
  assert.deepEqual(ev.map((e) => [e.kind, e.state]), [["setting", "done"], ["setting", "done"]]);
  assert.equal(d.prepare("SELECT COUNT(*) n FROM kind_choices").get().n, 2);
});

test("per word: usually kept stops the asking, usually swapped picks the guess, and fewer than 3 still asks", async () => {
  const { db } = await fresh();
  for (let i = 0; i < 2; i++) await recordChoice(db, person, { text: "An idea: the missing piece is a weekly digest " + i, chosen: "idea" });
  assert.equal(await rule(db, "missing"), "ask", "2 answers are not enough to learn from");
  await recordChoice(db, person, { text: "Missing: a way to pin a card", chosen: "idea" });
  assert.equal(await rule(db, "missing"), "skip");
  for (let i = 0; i < 3; i++) await recordChoice(db, person, { text: "Printing is broken again " + i, chosen: "issue" });
  assert.equal(await rule(db, "broken"), "swap");
  for (const k of ["idea", "issue", "idea", "issue"]) await recordChoice(db, person, { text: "We should look at the wrong totals", chosen: k });
  assert.equal(await rule(db, "wrong"), "ask", "a mix is learned as a mix");
  const m = (await learned(db)).find((w) => w.word === "missing");
  assert.deepEqual([m.guess, m.kept, m.swapped], ["problem", 3, 0]);
});

test("a reset is a line too: the word starts over and the old answers stay", async () => {
  const { d, db } = await fresh();
  for (let i = 0; i < 3; i++) await recordChoice(db, person, { text: "Printing is broken again " + i, chosen: "issue" });
  await assert.rejects(resetWord(db, lead, "broken"), is(403, /person/));
  await assert.rejects(resetWord(db, person, "pancake"), is(400, /word/));
  await resetWord(db, person, "broken");
  assert.equal(await rule(db, "broken"), undefined);
  assert.equal(d.prepare("SELECT COUNT(*) n FROM kind_choices").get().n, 3, "a reset deleted answers");
  await recordChoice(db, person, { text: "Broken link on the Hub", chosen: "issue" });
  assert.equal((await learned(db)).find((w) => w.word === "broken").swapped, 1);
});

test("coordinators learn too: a person's sort is kept, and to_sort shows the kinds chosen before for the same words", async () => {
  const { db } = await fresh();
  const first = await fileCapture(db, person, { text: "The office printer is stuck on page 2" });
  await sortCapture(db, person, first.id, { kind: "todo" });
  await recordChoice(db, person, { text: "My laptop is stuck updating", chosen: "issue" });
  const c = await fileCapture(db, person, { text: "The scanner is stuck again" });
  const told = await checkIn(db, lead, "Main");
  const mine = told.to_sort.find((x) => x.id === c.id);
  assert.deepEqual(mine.chosen_before, { word: "stuck", kinds: { issue: 1, todo: 1 } });
  const plain = await fileCapture(db, person, { text: "Lunch with Max on Friday" });
  assert.equal((await checkIn(db, lead, "Main")).to_sort.find((x) => x.id === plain.id).chosen_before, undefined);
});

test("over HTTP: an answer, the list and a reset; and an agent's sort teaches nothing", async () => {
  const { d, env, db } = await fresh();
  const call = (method, path, b) => respond(new Request(`https://brain.test${path}`, {
    method, headers: { "content-type": "application/json", "x-brain-tenant": "northwind", "x-brain-actor": "sam", "x-brain-role": "owner" }, body: b ? JSON.stringify(b) : undefined,
  }), env);
  assert.equal((await call("POST", "/api/learned", { text: "The board is blank", chosen: "issue" })).status, 201);
  const list = await (await call("GET", "/api/learned")).json();
  assert.deepEqual(list.words.map((w) => w.word), ["blank"]);
  assert.equal((await call("POST", "/api/learned/reset", { word: "blank" })).status, 200);
  const c = await fileCapture(db, person, { text: "The board is blank again" });
  await sortCapture(db, lead, c.id, { kind: "problem" });
  assert.equal(d.prepare("SELECT COUNT(*) n FROM kind_choices").get().n, 1, "an agent's sort was kept as a choice");
});

test("the page: the box follows what was learned, records each answer, and the Library lists the words with a reset", () => {
  const send = fn("captureBox");
  assert.match(send, /triggerWord\(words\)/);
  assert.match(send, /"skip"/);
  assert.match(send, /"swap"/);
  assert.match(send, /\/api\/learned/);
  const lib = fn("drawLearned");
  assert.match(lib, /What the Brain has learned/);
  assert.match(lib, /\/api\/learned\/reset/);
  assert.match(fn("drawLibrary"), /drawLearned\(/);
  const src = readFileSync(new URL("../src/learn.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\b(UPDATE|DELETE)\b/, "the learning table is append only");
});

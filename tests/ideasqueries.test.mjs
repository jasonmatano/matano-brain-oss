// P143 (card 2c75be9e): the Ideas page asked the database twice per idea (its latest feedback, whether it started).
// It now takes the same few queries however many ideas there are, with the same answers.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { addNote } from "../src/cards.js";
import { sendIdea, listIdeas, startIdea } from "../src/ideas.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant", agent: "Business-Main" };
const counted = (db) => {
  let n = 0; const wrap = {};
  for (const k of Object.keys(db)) wrap[k] = ["all", "first", "run"].includes(k) ? (...a) => { n++; return db[k](...a); } : db[k];
  return { db: wrap, calls: () => n };
};

test("ideas, their feedback and their start take a fixed number of queries", async () => {
  const { env } = world();
  const db = tenantDb(env.DB, "northwind");
  const a = await sendIdea(db, person, { text: "A weekly digest email of what the Brain finished" });
  await addNote(db, bot, a.card_id, "Worth it: maybe. Effort: small.");
  await addNote(db, bot, a.card_id, "Worth it: yes. Effort: small. Next: draft it.");
  const one = counted(db); const first = await listIdeas(one.db);
  for (let i = 0; i < 6; i++) await sendIdea(db, person, { text: "Another idea worth a look, number " + i });
  const started = await startIdea(db, person, a.card_id);
  const many = counted(db); const all = await listIdeas(many.db);
  assert.equal(first.length, 1); assert.equal(all.length, 7);
  assert.equal(many.calls(), one.calls()); assert.ok(many.calls() <= 4, "got " + many.calls()); // the fourth reads related ideas (P180)
  const got = all.find((i) => i.card_id === a.card_id);
  assert.match(got.feedback.text, /^Worth it: yes/);
  assert.equal(got.feedback.by, "Business-Main");
  assert.equal(got.started, started.card_id);
  assert.equal(all.filter((i) => i.card_id !== a.card_id).every((i) => i.feedback === null && i.started === null), true);
});

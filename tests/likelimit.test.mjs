// The Brain logged "D1_ERROR: LIKE or GLOB pattern too complex" from the notes search on 19 Dec 2026. D1 refuses a
// LIKE pattern over 50 bytes, and the searches passed up to 200 characters of what was typed as one pattern.
// tests/helpers/d1.mjs now refuses the same way D1 does, so each search below failed before the fix.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb, likeTerm } from "../src/db.js";
import { writeNote, listNotes } from "../src/notes.js";
import { createCard, listCards } from "../src/cards.js";
import { remember, recall } from "../src/knowledge.js";
import { askBrain } from "../src/askbrain.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" };
const LONG = "what did we decide about the outreach mailboxes for example.com and the warmup schedule last week";
const bytes = (s) => Buffer.byteLength(s, "utf8");

test("a search pattern never passes the 50 bytes D1 allows, escapes included, and keeps % and _ literal", () => {
  for (const t of ["short", LONG, "%".repeat(80), "_a\\b".repeat(30), "caf\u00e9 \u00fc".repeat(20), "x".repeat(48), "x".repeat(49)]) {
    const p = likeTerm(t);
    assert.ok(bytes(p) <= 50, `${bytes(p)} bytes for ${t.slice(0, 20)}`);
    assert.ok(p.startsWith("%") && p.endsWith("%"));
    assert.doesNotMatch(p.slice(1, -1).replace(/\\[\\%_]/g, ""), /[%_\\]/, "every % _ \\ inside is escaped");
  }
  assert.equal(likeTerm("50%_off"), "%50\\%\\_off%");
  assert.equal(likeTerm("x".repeat(48)), `%${"x".repeat(48)}%`, "exactly 50 bytes is allowed");
  assert.equal(likeTerm("x".repeat(49)), `%${"x".repeat(48)}%`);
  assert.equal(likeTerm("caf\u00e9".repeat(20)).includes("\ufffd"), false, "a character is never cut in half");
});

test("notes, cards, knowledge and Ask the Brain all take a long search, and still find what matches", async () => {
  const { env } = world();
  const db = tenantDb(env.DB, "northwind");
  await writeNote(db, person, { text: "We decided the outreach mailboxes for example.com finish warmup before any cold email, schedule set last week", kind: "business" });
  await writeNote(db, person, { text: "Lunch with the team", kind: "personal" });
  const notes = await listNotes(db, { q: "decided the outreach mailboxes for example.com and the warmup schedule from last week" });
  assert.deepEqual(notes.map((n) => n.kind), ["business"], "every word of the search is in the note");
  assert.equal((await listNotes(db, { q: "outreach mailboxes" })).length, 1);
  assert.equal((await listNotes(db, { q: "mailboxes outreach" })).length, 1, "words in any order");
  assert.equal((await listNotes(db, { q: "outreach lunch" })).length, 0, "a note needs every word");

  await createCard(db, person, { title: "Warm up the example.com outreach mailboxes", area: "outreach" });
  assert.equal((await listCards(db, { q: "outreach mailboxes for example.com and the warmup schedule last week again" })).length, 0);
  assert.equal((await listCards(db, { q: "example.com outreach mailboxes, the ones on the warmup schedule from last week" })).length, 0);
  assert.equal((await listCards(db, { q: "outreach mailboxes example.com" })).length, 1);
  assert.equal((await listCards(db, { q: "x".repeat(120) })).length, 0);

  await remember(db, person, { kind: "fact", title: "Outreach mailboxes warm up first", text: "The example.com outreach mailboxes finish warmup before any cold email goes out." });
  assert.equal((await recall(db, { q: "y".repeat(150) })).length, 0);
  assert.equal((await recall(db, { q: "outreach warmup" })).length, 1);

  const r = await askBrain(env, db, "status of " + "z".repeat(120) + " and the outreach mailboxes", { fetchFn: async () => { throw new Error("no model here"); } })
    .catch((e) => e);
  assert.doesNotMatch(String(r && (r.message || r.answer || r)), /D1_ERROR/);
});

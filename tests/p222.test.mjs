// P222 (card 4ddf236f, Host-Main log 23483): a "Board problem" report filed with nobody named goes to whoever fixed the
// last board problem, instead of sitting in every Engineer's ready list.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, getCard, updateCard } from "../src/cards.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" };
const fresh = () => {
  const { d, env } = world();
  const put = (name) => d.prepare("INSERT INTO agents (tenant_id, id, name, provider, roles_json, last_seen_at) VALUES ('northwind', ?, ?, 'claude', '[\"Engineer\"]', datetime('now'))").run("a-" + name, name);
  put("Fixer"); put("Other");
  return { d, db: tenantDb(env.DB, "northwind") };
};
const report = (db, extra = {}) => createCard(db, person, { title: "Board problem: the button is gone", lane: "queued", priority: "high", area: "Board", role: "Engineer", type: "problem", action: "Reproduce it, fix it.", ...extra });

test("a board problem with no owner goes to whoever closed the last board problem", async () => {
  const { db } = fresh();
  const old = await createCard(db, person, { title: "Board problem: earlier", lane: "progress", owner: "Fixer", area: "Board", type: "problem", action: "fix" });
  await updateCard(db, person, old.id, old.version, { lane: "done" });
  const other = await createCard(db, person, { title: "Some other done work", lane: "progress", owner: "Other", area: "Sites", type: "problem", action: "fix" });
  await updateCard(db, person, other.id, other.version, { lane: "done" });
  const c = await report(db);
  assert.equal((await getCard(db, c.id)).owner, "Fixer");
});

test("a named owner stands, and with no board problem ever closed nobody is picked", async () => {
  const { db } = fresh();
  assert.equal((await getCard(db, (await report(db)).id)).owner, null);
  assert.equal((await getCard(db, (await report(db, { title: "Board problem: two", owner: "Other" })).id)).owner, "Other");
});

test("a removed fixer is not picked", async () => {
  const { d, db } = fresh();
  const old = await createCard(db, person, { title: "Board problem: earlier", lane: "progress", owner: "Fixer", area: "Board", type: "problem", action: "fix" });
  await updateCard(db, person, old.id, old.version, { lane: "done" });
  d.prepare("UPDATE agents SET removed_at = datetime('now') WHERE name = 'Fixer'").run();
  assert.equal((await getCard(db, (await report(db)).id)).owner, null);
});

test("a capture sorted as a problem with the Brain goes to the same fixer", async () => {
  const { db } = fresh();
  const { fileCapture, sortCapture } = await import("../src/capture.js");
  const old = await createCard(db, person, { title: "Board problem: earlier", lane: "progress", owner: "Fixer", area: "Board", type: "problem", action: "fix" });
  await updateCard(db, person, old.id, old.version, { lane: "done" });
  const cap = await fileCapture(db, person, { text: "The Library tab is blank on my phone" });
  await sortCapture(db, person, cap.id, { kind: "problem" });
  assert.equal((await getCard(db, cap.id)).owner, "Fixer");
});

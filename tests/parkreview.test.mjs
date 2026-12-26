// P94: a parked card's look-again day wakes its owner. On 28 Nov ten parked cards were days past review_on with nothing
// written since, mostly Codex and Host sessions that only move when told: nothing told them the day had come.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, addNote } from "../src/cards.js";
import { wakeList } from "../src/work.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const bot = { name: "sam via Claude", kind: "assistant" };
const items = async (db, agent) => ((await wakeList(db)).agents.find((a) => a.agent === agent) || { items: [] }).items;

test("on its review day a parked card wakes its owner every hour until something is written; two days late, the coordinators too", async () => {
  const { d, env } = world();
  seedAgents(d, ["Codex", "Lead"]);
  d.prepare("UPDATE agents SET roles_json = '[\"Coordinator\"]' WHERE name = 'Lead'").run();
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-3 hours')").run();
  const db = tenantDb(env.DB, "northwind");
  const park = (title, day) => createCard(db, bot, { title, owner: "Codex", lane: "parked", review_on: day, waiting: "Apple review, resubmitted 2026-11-20", action: "Check the review" }, { rules: false });
  const today = new Date().toISOString().slice(0, 10), ago = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const due = await park("Due today", today);
  const late = await park("Three days late", ago(3));
  const later = await park("Not yet", "2099-01-01");
  // Written on before today: the owner has not looked since the day came.
  d.prepare("UPDATE cards SET updated_at = datetime('now', '-5 days')").run();
  d.prepare("UPDATE card_log SET at = datetime('now', '-5 days')").run();
  const codex = await items(db, "Codex");
  assert.deepEqual(codex.filter((i) => i.kind === "review_due").map((i) => i.card_id).sort(), [due.id, late.id].sort());
  assert.ok(!codex.some((i) => i.card_id === later.id));
  assert.deepEqual((await items(db, "Lead")).filter((i) => i.kind === "review_overdue").map((i) => i.card_id), [late.id]);
  // The owner writes on it: it has looked, so neither is told again.
  await addNote(db, bot, late.id, "Checked: still in review, re-parked mentally; looking again tomorrow.");
  assert.ok(!(await items(db, "Codex")).some((i) => i.card_id === late.id));
  assert.ok(!(await items(db, "Lead")).some((i) => i.card_id === late.id));
});

test("a backlog card with a revisit day wakes its owner on that day, and one with no owner wakes the coordinators", async () => {
  // 28 Nov: "Brain as a product" sat in Backlog with "Revisit 1 Dec" and no owner, so nothing would ever revisit it.
  const { d, env } = world();
  seedAgents(d, ["Grok", "Lead"]);
  d.prepare("UPDATE agents SET roles_json = '[\"Coordinator\"]' WHERE name = 'Lead'").run();
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-3 hours')").run();
  const db = tenantDb(env.DB, "northwind");
  const today = new Date().toISOString().slice(0, 10);
  const owned = await createCard(db, bot, { title: "Referral partner research", owner: "Grok", lane: "backlog", review_on: today, action: "Ask again" }, { rules: false });
  const orphan = await createCard(db, bot, { title: "Brain as a product", lane: "backlog", review_on: today, action: "Revisit" }, { rules: false });
  const idea = await createCard(db, bot, { title: "Someday idea", lane: "backlog", action: "Nothing yet" }, { rules: false });
  d.prepare("UPDATE cards SET updated_at = datetime('now', '-5 days')").run();
  d.prepare("UPDATE card_log SET at = datetime('now', '-5 days')").run();
  assert.deepEqual((await items(db, "Grok")).filter((i) => i.kind === "review_due").map((i) => i.card_id), [owned.id]);
  const lead = (await items(db, "Lead")).filter((i) => i.kind === "review_due").map((i) => i.card_id);
  assert.deepEqual(lead, [orphan.id]);
  assert.ok(![...lead].includes(idea.id));
});

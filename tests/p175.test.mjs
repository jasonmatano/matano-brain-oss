// P175 (card 7b867aa9): the watcher's "N new items" counts only news, and a card that waits on another open card
// is never called idle or stuck.
// 1. A card that waits on a person is not an hourly wake item. The daily unasked sweep already puts that reminder in
//    the owner's inbox once, so the hourly count matched the person's open asks and each nudge found nothing to do.
// 2. A card whose waiting names an open card, by id or by ref, is skipped by the wake list, the idle sweep and the
//    board's idle count, however quiet the card it waits on. On 5 Dec the idle sweep flagged 691575f7 and ad1a905b,
//    which both wait on gts-partner-studio, a quiet open card.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { putAgent, wakeList } from "../src/work.js";
import { sweepIdle, idleCards } from "../src/idle.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" };
const bot = { name: "sam via Claude", kind: "assistant", agent: "Builder" };

const fresh = async () => {
  const { d, env } = world();
  const db = tenantDb(env.DB, "northwind");
  d.prepare("INSERT INTO members (tenant_id, email, name, role) VALUES ('northwind', 'sam@example.com', 'Sam', 'owner')").run();
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"] });
  await putAgent(db, person, { name: "Main", provider: "claude", roles: ["Coordinator"] });
  return { d, db };
};
// Everything on every card happened five hours ago, and nobody has checked in since.
const allQuiet = (d) => {
  d.prepare("UPDATE cards SET created_at = datetime('now', '-5 hours'), updated_at = datetime('now', '-5 hours')").run();
  d.prepare("UPDATE card_log SET at = datetime('now', '-5 hours')").run();
  d.prepare("UPDATE events SET at = datetime('now', '-5 hours')").run();
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-5 hours')").run();
};
const kinds = async (db) => (await wakeList(db)).agents.flatMap((a) => a.items.map((i) => [a.agent, i.kind, i.card_id]));

test("a card that waits on a person is not counted as a new item; a quiet card with no wait still is", async () => {
  const { d, db } = await fresh();
  const quiet = await createCard(db, bot, { title: "Engine", lane: "progress", owner: "Builder", action: "Build the steps" });
  const onSam = await createCard(db, bot, { title: "Worker", lane: "progress", owner: "Builder", action: "Create the Worker", waiting: "Sam to approve wrangler in this session" });
  allQuiet(d);
  const items = await kinds(db);
  assert.deepEqual(items.filter((i) => i[2] === onSam.id), [], "a card waiting on the person was counted as news");
  assert.deepEqual(items.filter((i) => i[2] === quiet.id), [["Builder", "work_stuck", quiet.id]]);
});

test("a card waiting on an open card, by id or by ref, is neither stuck nor idle, however quiet that card is", async () => {
  const { d, db } = await fresh();
  const blocker = await createCard(db, bot, { title: "Partner studio", lane: "parked", owner: "Main", ref: "gts-partner-studio", waiting: "Apple review", review_on: "2099-01-01" }, { rules: false });
  const byId = await createCard(db, bot, { title: "Header", lane: "progress", owner: "Builder", action: "Check the header", waiting: `Card ${blocker.id.slice(0, 8)}` });
  const byRef = await createCard(db, bot, { title: "Gift", lane: "progress", owner: "Builder", action: "Check the gift", waiting: "gts-partner-studio producing a gift credit" });
  const done = await createCard(db, bot, { title: "Old", lane: "done", owner: "Main", ref: "old-thing" }, { rules: false });
  const onDone = await createCard(db, bot, { title: "On done", lane: "progress", owner: "Builder", action: "Ship", waiting: "old-thing" });
  allQuiet(d);
  const stuck = (await kinds(db)).map((i) => i[2]);
  assert.ok(!stuck.includes(byId.id), "a card waiting on an open card by id was called stuck");
  assert.ok(!stuck.includes(byRef.id), "a card waiting on an open card by ref was called stuck");
  assert.ok(stuck.includes(onDone.id), "a card waiting on a finished card is stuck: that wait is over");
  const idle = await idleCards(db);
  assert.deepEqual([byId.id, byRef.id].filter((id) => idle.has(id)), [], "the board counted a card waiting on an open card as idle");
  assert.ok(idle.has(onDone.id));
  const swept = (await sweepIdle(db)).map((x) => x.card_id);
  assert.ok(!swept.includes(byId.id) && !swept.includes(byRef.id), "the idle sweep nudged a card waiting on an open card");
  assert.ok(swept.includes(onDone.id));
  assert.ok(done);
});

// P142 (card 9fb04b4f, Helper2's 10 to 30 second loads): every board load asks for the agents' open conversations. That
// made one database round trip per line agents sent each other in the last day (145 in production on 3 Dec), one
// after another. It is now a fixed number of queries however many lines there are.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, addNote } from "../src/cards.js";
import { agentTalk } from "../src/work.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const as = (agent) => ({ name: "sam via Claude", kind: "assistant", agent });
const counted = (db) => {
  let n = 0;
  const wrap = {};
  for (const k of Object.keys(db)) wrap[k] = typeof db[k] === "function" && ["all", "first", "run"].includes(k) ? (...a) => { n++; return db[k](...a); } : db[k];
  return { db: wrap, calls: () => n };
};

test("the open conversations take the same few queries for 2 lines or 20", async () => {
  const { d, env } = world(); seedAgents(d, ["Helper2", "Brain-Build"]);
  const db = tenantDb(env.DB, "northwind");
  const c = await createCard(db, as("Brain-Build"), { title: "Brain revamp", owner: "Brain-Build", lane: "progress", action: "Build" });
  const each = async () => { const k = counted(db); const t = await agentTalk(k.db); return [t.length, k.calls()]; };
  for (let i = 0; i < 2; i++) await addNote(db, as("Helper2"), c.id, "Line " + i, { to: "Brain-Build" });
  const [few, callsFew] = await each();
  for (let i = 2; i < 20; i++) await addNote(db, as("Helper2"), c.id, "Line " + i, { to: "Brain-Build" });
  const [many, callsMany] = await each();
  assert.equal(few, 2); assert.equal(many, 20);
  assert.equal(callsMany, callsFew);
  assert.ok(callsMany <= 2, "at most 2 queries, got " + callsMany);
  // Still closed by the addressee answering.
  await addNote(db, as("Brain-Build"), c.id, "On it.");
  assert.equal((await agentTalk(db)).length, 0);
});

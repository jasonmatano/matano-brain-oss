// P196 (card 4b6555ab, 7 Dec): D1 was overloaded again at 15:15 on a board read. Each read worked out, for every card
// in Done, when it got there and who moved it, by walking every event the card ever had (twice), and agentTalk walked
// every note ever written. Two partial indexes (migration 0028) make both reads go straight to the rows they need.
// These ask SQLite for its plan for the exact queries the code runs, so dropping an index or letting the query drift
// from the index's WHERE turns them red.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { listCards } from "../src/cards.js";
import { agentTalk } from "../src/work.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const planOf = async (d, env, run) => {
  const db = tenantDb(env.DB, "northwind");
  const seen = [];
  await run({ ...db, all: async (sql, ...b) => { seen.push(sql); return db.all(sql, ...b); } });
  return seen.map((sql) => d.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...new Array((sql.match(/\?\d+/g) || []).reduce((m, s) => Math.max(m, Number(s.slice(1))), 0)).fill("northwind")).map((r) => r.detail).join(" | "));
};

test("the board's done times read the event that closed the card through events_done", async () => {
  const { d, env } = world(); seedAgents(d, ["Builder"]);
  const plans = await planOf(d, env, (db) => listCards(db, { limit: 1000 }));
  const board = plans.find((p) => /CORRELATED SCALAR SUBQUERY/.test(p));
  assert.ok(board, "no board query seen");
  const done = board.match(/SEARCH e USING [A-Z ]*INDEX (\w+)/g) || [];
  assert.ok(done.length >= 2, board);
  for (const s of done) assert.match(s, /events_done$/, board);
});

test("agents talking reads only addressed lines, through card_log_to", async () => {
  const { d, env } = world(); seedAgents(d, ["Builder"]);
  const plans = await planOf(d, env, (db) => agentTalk(db));
  assert.match(plans[0], /SEARCH l USING INDEX card_log_to \(tenant_id=\? AND at>\?\)/, plans[0]);
});

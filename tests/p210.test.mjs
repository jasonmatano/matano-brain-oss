// P210 (8 Dec): the daily dormant sweep found each agent's last card write with one GROUP BY over every card event,
// 62 thousand rows on 8 Dec. It now asks per agent, and events_agent_done (tenant_id, agent, at) answers each from
// one index entry.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { sweepDormant } from "../src/work.js";
import { world, seedAgents } from "./helpers/d1.mjs";

test("the dormant sweep reads each agent's last card write from the index, never the whole events table", async () => {
  const { d, env } = world(); seedAgents(d, ["Builder", "Quiet"]);
  const db = tenantDb(env.DB, "northwind");
  const seen = [];
  const spy = { ...db, all: async (sql, ...b) => { seen.push(sql); return db.all(sql, ...b); }, first: async (sql, ...b) => { seen.push(sql); return db.first(sql, ...b); } };
  await sweepDormant(spy);
  const reads = seen.filter((s) => /FROM events/.test(s));
  assert.ok(reads.length, "no events read seen");
  for (const sql of reads) {
    assert.doesNotMatch(sql, /GROUP BY/, "the sweep went back to one read over every agent's events");
    const plan = d.prepare(`EXPLAIN QUERY PLAN ${sql}`).all("northwind", "Builder").map((r) => r.detail).join(" | ");
    assert.match(plan, /SEARCH events USING (COVERING )?INDEX events_agent_done \(tenant_id=\? AND agent=\?\)/, plan);
  }
});

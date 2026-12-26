// P203 (card 4b6555ab, 7 Dec): after P200 to P202 the watcher's wake poll still read about 114 thousand rows every 30
// seconds. Two reads did most of it. The work log catch-up's oldest event (MIN(at)) walked every event: it is kept once
// found, but in production a kept value does not outlive the request, so events_at (tenant_id, at) answers it from the
// first index entry instead. And the dormant agents list asked, for each dormant agent, whether it owns an open card,
// walking every card each time: cards_owner_open (tenant_id, owner) on cards not in Done answers that from the index.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { dormantAgents } from "../src/work.js";
import { catchUpWorkLog } from "../src/worklog.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const plans = async (run) => {
  const { d, env } = world(); seedAgents(d, ["Builder", "Old"]);
  d.prepare("UPDATE agents SET dormant_at = datetime('now') WHERE name = 'Old'").run();
  d.prepare("INSERT INTO cards (tenant_id, id, title, lane, ord) VALUES ('northwind', 'k1', 'K', 'inbox', 0)").run();
  d.prepare("INSERT INTO events (tenant_id, card_id, actor, kind, state, changes_json, at) VALUES ('northwind', 'k1', 'x', 'create', 'done', '{}', datetime('now'))").run();
  const db = tenantDb(env.DB, "northwind");
  const seen = [];
  const spy = { ...db, all: async (sql, ...b) => { seen.push(sql); return db.all(sql, ...b); }, first: async (sql, ...b) => { seen.push(sql); return db.first(sql, ...b); } };
  await run(spy);
  const plan = (sql) => d.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...new Array((sql.match(/\?\d+/g) || []).reduce((m, s) => Math.max(m, Number(s.slice(1))), 0)).fill("northwind")).map((r) => r.detail).join(" | ");
  return seen.map((sql) => ({ sql, plan: plan(sql) }));
};

test("the oldest event is read from the first entry of events_at", async () => {
  const r = (await plans((db) => catchUpWorkLog({}, db))).find((x) => /MIN\(at\)/.test(x.sql));
  assert.ok(r, "no oldest event read seen");
  assert.match(r.plan, /SEARCH events USING (COVERING )?INDEX events_at/, r.plan);
});

test("the dormant list asks about open cards through cards_owner_open, not every card", async () => {
  const r = (await plans((db) => dormantAgents(db))).find((x) => /dormant_at IS NOT NULL/.test(x.sql));
  assert.ok(r);
  assert.doesNotMatch(r.plan, /SCAN c\b/, r.plan);
  assert.match(r.plan, /SEARCH c USING (COVERING )?INDEX cards_owner_open \(tenant_id=\? AND owner=\?\)/, r.plan);
  assert.doesNotMatch(r.plan, /SCAN k\b/, r.plan);
});

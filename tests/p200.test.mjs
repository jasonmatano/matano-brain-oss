// P200 (card 4b6555ab, 7 Dec): the Heavy read lines P199 keeps named the cause of the D1 overloads. The watcher's
// GET /api/wake read about 2.3 million rows every 30 seconds, almost all in the inbox's query for lines one agent sent
// another. For each line it asks whether anything on the same card came after it (card_id = ? AND id > ?), and with
// only events_newest (tenant_id, id) to go on SQLite walked every later event in the workspace. Migration 0030 gives
// it (tenant_id, card_id, id) on events and card_log, and the sent lines are read from the oldest last check-in on,
// through card_log_to. These ask SQLite for its plan for the exact queries inbox() runs.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { inbox } from "../src/cards.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const plans = async (opts) => {
  const { d, env } = world(); seedAgents(d, ["Builder", "Helper2"]);
  const db = tenantDb(env.DB, "northwind");
  const seen = [];
  await inbox({ ...db, all: async (sql, ...b) => { seen.push(sql); return db.all(sql, ...b); } }, opts);
  const plan = (sql) => d.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...new Array((sql.match(/\?\d+/g) || []).reduce((m, s) => Math.max(m, Number(s.slice(1))), 0)).fill("northwind")).map((r) => r.detail);
  return seen.filter((s) => /FROM card_log l JOIN cards c|CROSS JOIN card_log l/.test(s)).map(plan);
};
const laterOnCard = (steps) => steps.filter((s) => /^SEARCH [ewa] USING/.test(s));

for (const [name, opts] of [["the wake list (every agent)", { limit: 200 }], ["one agent's check_in", { agent: "Builder", since: "" }]]) {
  test(`${name}: "anything later on this card" reads only that card's rows`, async () => {
    const both = await plans(opts);
    assert.equal(both.length, 2);
    for (const steps of both) {
      const later = laterOnCard(steps);
      assert.ok(later.length >= 2, steps.join(" | "));
      for (const s of later.filter((x) => !/agents_name/.test(x))) assert.match(s, /USING (COVERING )?INDEX (events_card_id|card_log_card_id) \(tenant_id=\? AND card_id=\? AND id>\?\)/, steps.join(" | "));
    }
  });
  // P205: each addressee's lines from its own last check-in on, so a dormant agent's old check-in does not make every
  // agent's lines since then be read.
  test(`${name}: lines sent to an agent are read per addressee, from its own last check-in`, async () => {
    const [, sent] = await plans(opts);
    const first = sent.findIndex((s) => /^SEARCH a /.test(s)), lines = sent.findIndex((s) => /^SEARCH l /.test(s));
    assert.ok(first >= 0 && first < lines, sent.join(" | "));
    assert.match(sent[lines], /USING INDEX card_log_to_agent \(tenant_id=\? AND to_agent=\? AND at>\?\)/, sent.join(" | "));
  });
}

// The wake poll also asked for the workspace's oldest event on every call, a walk of every event (43k rows), though
// the answer never changes once there is one. It is worked out once per Worker and kept.
test("the work log catch-up reads the oldest event once, not on every poll", async () => {
  const { catchUpWorkLog } = await import("../src/worklog.js");
  const { d, env } = world();
  d.prepare("INSERT INTO cards (tenant_id, id, title, lane, ord) VALUES ('northwind', 'k1', 'K', 'inbox', 0)").run();
  d.prepare("INSERT INTO events (tenant_id, card_id, actor, kind, state, changes_json, at) VALUES ('northwind', 'k1', 'x', 'create', 'done', '{}', datetime('now'))").run();
  const db = tenantDb(env.DB, "northwind");
  let oldest = 0;
  const spy = { ...db, first: async (sql, ...b) => { if (/MIN\(at\)/.test(sql)) oldest++; return db.first(sql, ...b); } };
  await catchUpWorkLog({}, spy); await catchUpWorkLog({}, spy); await catchUpWorkLog({}, spy);
  assert.equal(oldest, 1);
});

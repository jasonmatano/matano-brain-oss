// P201 (card 4b6555ab, 7 Dec): after P200 the Heavy read lines showed one more walk of the whole events table. A card's
// last 20 changes (card_id = ? ORDER BY id DESC LIMIT 20) read events_newest (tenant_id, id) backwards from the newest
// event until 20 were that card's: 53 thousand rows for each card opened, each ask answered, each sweep. ORDER BY +id
// keeps the order and lets SQLite search the card through events_card instead. Beyond that query, no events read that
// names one card may walk events_newest, which only the board's freshness stamp (src/boardcache.js) is for.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { cardFull } from "../src/files.js";
import { wakeList } from "../src/work.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const planned = async (run) => {
  const { d, env } = world(); seedAgents(d, ["Builder"]);
  const db = tenantDb(env.DB, "northwind");
  const card = await createCard(db, { name: "Builder via Claude", kind: "assistant", agent: "Builder" }, { title: "T", lane: "progress", owner: "Builder", action: "go" });
  const seen = [];
  const spy = { ...db, all: async (sql, ...b) => { seen.push(sql); return db.all(sql, ...b); }, first: async (sql, ...b) => { seen.push(sql); return db.first(sql, ...b); } };
  await run(spy, card);
  const plan = (sql) => d.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...new Array((sql.match(/\?\d+/g) || []).reduce((m, s) => Math.max(m, Number(s.slice(1))), 0)).fill("northwind")).map((r) => r.detail).join(" | ");
  return seen.filter((s) => /FROM events/.test(s)).map((sql) => ({ sql, plan: plan(sql) }));
};

test("a card's last 20 changes search that card, not every event", async () => {
  const reads = await planned((db, card) => cardFull(db, card.id));
  const changes = reads.find((r) => /LIMIT 20/.test(r.sql));
  assert.ok(changes, "no changes read seen");
  assert.match(changes.plan, /SEARCH events USING INDEX events_card \(tenant_id=\? AND card_id=\?\)/, changes.plan);
});

for (const [name, run] of [["opening a card", (db, card) => cardFull(db, card.id)], ["the wake list", (db) => wakeList(db)]]) {
  test(`${name}: no events read about one card walks events_newest`, async () => {
    for (const r of await planned(run)) {
      if (/card_id = \?\d/.test(r.sql)) assert.doesNotMatch(r.plan, /events_newest/, r.sql + "\n" + r.plan);
    }
  });
}

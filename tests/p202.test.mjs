// P202 (card 4b6555ab, 7 Dec): the board's activity strip (GET /api/today) took the titles of today's cards with
// id IN (SELECT card_id FROM events WHERE at >= midnight), which no index serves, so it walked every event (53 thousand
// rows) on each board load. It already holds those cards' ids from its first read, so it asks for just those cards.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, updateCard } from "../src/cards.js";
import { todayActivity } from "../src/work.js";
import { world, seedAgents } from "./helpers/d1.mjs";

test("today's titles are read by card id, without walking the events", async () => {
  const { d, env } = world(); seedAgents(d, ["Builder"]);
  const db = tenantDb(env.DB, "northwind");
  const who = { name: "Builder via Claude", kind: "assistant", agent: "Builder" };
  const a = await createCard(db, who, { title: "Alpha", lane: "queued" });
  await createCard(db, who, { title: "Beta", lane: "inbox" });
  await updateCard(db, who, a.id, a.version, { lane: "progress", owner: "Builder", action: "go" });
  const seen = [];
  const today = await todayActivity({ ...db, all: async (sql, ...b) => { seen.push([sql, b]); return db.all(sql, ...b); } });
  assert.deepEqual([...new Set(today.map((t) => t.card_title))].sort(), ["Alpha", "Beta"]);
  const [sql, binds] = seen.find(([s]) => /FROM cards/.test(s));
  const plan = d.prepare(`EXPLAIN QUERY PLAN ${sql}`).all("northwind", ...binds).map((r) => r.detail).join(" | ");
  assert.doesNotMatch(plan, /\bevents\b/, plan);
});

test("more cards than D1 binds at once still all get their titles", async () => {
  const { d, env } = world(); seedAgents(d, ["Builder"]);
  const db = tenantDb(env.DB, "northwind");
  const who = { name: "Builder via Claude", kind: "assistant", agent: "Builder" };
  for (let i = 0; i < 120; i++) await createCard(db, who, { title: "Card " + i, lane: "inbox" });
  // As D1 does, refuse a statement with more than 100 bound values.
  const capped = { ...db, all: async (sql, ...b) => { if (b.length + 1 > 100) throw new Error("D1_ERROR: too many SQL variables"); return db.all(sql, ...b); } };
  const today = await todayActivity(capped);
  assert.equal(today.length, 120);
  assert.ok(today.every((t) => /^Card \d+$/.test(t.card_title)), JSON.stringify(today.filter((t) => !t.card_title).slice(0, 2)));
});

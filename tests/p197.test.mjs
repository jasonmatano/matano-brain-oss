// P197 (card 4b6555ab, 7 Dec): D1 was overloaded again at 16:00. Every open board asks for the whole card list every
// 30 seconds, and the list was worked out again on every ask even when nothing had changed. It is now kept per
// workspace while no write has happened (the newest event is the stamp), for at most BOARD_CACHE_MS.
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { tenantDb } from "../src/db.js";
import { boardCards, BOARD_CACHE_MS } from "../src/boardcache.js";
import { database, d1 } from "./helpers/d1.mjs";

const setup = () => {
  const d = database();
  d.prepare("INSERT OR IGNORE INTO tenants (id, name) VALUES ('northwind', 'Acme Group'), ('acme', 'Acme')").run();
  const seen = { lists: 0 };
  const env = { DB: d1(d, { onPrepare: (sql) => { if (/AS last_log_at/.test(sql) && /ORDER BY CASE lane/.test(sql)) seen.lists++; } }), DEV_AUTH: "1" };
  const call = async (path, { method = "GET", tenant = "northwind", body } = {}) => (await worker.fetch(new Request(`https://brain.test${path}`, {
    method, headers: { "x-brain-tenant": tenant, "x-brain-actor": "sam", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
  }), env)).json();
  return { d, env, seen, call };
};

test("a second board read with nothing written gives the kept list; a write makes the next read fresh", async () => {
  const { seen, call } = setup();
  const { card } = await call("/api/cards", { method: "POST", body: { title: "First" } });
  const a = await call("/api/cards?limit=1000&slim=1");
  assert.equal(seen.lists, 1);
  const b = await call("/api/cards?limit=1000&slim=1");
  assert.equal(seen.lists, 1, "the list was worked out again with nothing written");
  assert.deepEqual(b, a);
  await call(`/api/cards/${card.id}`, { method: "PATCH", body: { if_version: 1, patch: { title: "Renamed" } } });
  const c = await call("/api/cards?limit=1000&slim=1");
  assert.equal(seen.lists, 2, "a write did not make the next read fresh");
  assert.equal(c.cards[0].title, "Renamed");
  await call(`/api/cards/${card.id}/log`, { method: "POST", body: { text: "A line." } });
  await call("/api/cards?limit=1000&slim=1");
  assert.equal(seen.lists, 3, "a new log line did not make the next read fresh");
});

test("each workspace and each set of options has its own list, and a search is never kept", async () => {
  const { seen, call } = setup();
  await call("/api/cards", { method: "POST", body: { title: "Ours" } });
  await call("/api/cards?limit=1000&slim=1");
  const theirs = await call("/api/cards?limit=1000&slim=1", { tenant: "acme" });
  assert.equal(seen.lists, 2);
  assert.deepEqual(theirs.cards, []);
  await call("/api/cards?limit=1000");
  assert.equal(seen.lists, 3, "the full list was given the slim one");
  await call("/api/cards?q=Ours"); await call("/api/cards?q=Ours");
  assert.equal(seen.lists, 5, "a search was kept");
});

test("the kept list lasts BOARD_CACHE_MS at most, and nothing is kept while a write is under way", async () => {
  const { d, env } = setup();
  const db = tenantDb(env.DB, "northwind");
  let built = 0; const build = async () => [++built];
  const t0 = 1_000_000_000_000;
  await boardCards(db, {}, build, t0);
  assert.deepEqual(await boardCards(db, {}, build, t0 + BOARD_CACHE_MS - 1), [1]);
  assert.deepEqual(await boardCards(db, {}, build, t0 + BOARD_CACHE_MS + 1), [2]);
  d.prepare("INSERT INTO events (tenant_id, actor, kind, state) VALUES ('northwind', 'x', 'update', 'started')").run();
  assert.deepEqual(await boardCards(db, {}, build, t0 + BOARD_CACHE_MS + 2), [3]);
  assert.deepEqual(await boardCards(db, {}, build, t0 + BOARD_CACHE_MS + 3), [4], "a list built during a write was kept");
  assert.ok(BOARD_CACHE_MS <= 2 * 60000);
});

test("the stamp is read through the events_newest index", async () => {
  const d = database();
  const plan = d.prepare("EXPLAIN QUERY PLAN SELECT id, state FROM events WHERE tenant_id = 'northwind' ORDER BY id DESC LIMIT 20").all().map((r) => r.detail).join(" | ");
  assert.match(plan, /USING INDEX events_newest/, plan);
});

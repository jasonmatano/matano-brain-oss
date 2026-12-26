// P195 (card 4b6555ab, 7 Dec): D1 was overloaded at 14:32 on a board read. Every GET /api/cards worked out the idle
// counts again (idleCards scans every open card's events), and each open tab and agent reads the board often. The
// counts change by the hour, so a workspace's are kept for IDLE_CACHE_MS and worked out again after.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { idleCardsCached, IDLE_CACHE_MS } from "../src/idle.js";
import { world, seedAgents } from "./helpers/d1.mjs";

test("idle counts are worked out once per workspace per window, not on every board read", async () => {
  const { d, env } = world(); seedAgents(d, ["Builder"]); seedAgents(d, ["Builder"], "acme");
  const counting = (tenant) => { const db = tenantDb(env.DB, tenant); const h = { ...db, n: 0 }; h.all = async (...a) => { h.n++; return db.all(...a); }; return h; };
  const a = counting("northwind"), b = counting("acme");
  await createCard(tenantDb(env.DB, "northwind"), { name: "x via Claude", kind: "assistant", agent: "Builder" }, { title: "T", lane: "progress", owner: "Builder", action: "go" });
  const t0 = 1_000_000_000_000;
  await idleCardsCached(a, t0);
  const first = a.n; assert.ok(first > 0);
  await idleCardsCached(a, t0 + IDLE_CACHE_MS - 1);
  assert.equal(a.n, first, "a second board read inside the window ran the idle queries again");
  await idleCardsCached(b, t0 + 1);
  assert.ok(b.n > 0, "another workspace was given the first one's counts");
  await idleCardsCached(a, t0 + IDLE_CACHE_MS + 1);
  assert.ok(a.n > first, "the counts were never worked out again");
  assert.ok(IDLE_CACHE_MS <= 5 * 60000);
});

test("the board's card list uses the kept counts", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(src, /const idle = await idleCardsCached\(db\);/);
});

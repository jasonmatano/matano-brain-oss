// NO QUERY RUNS WITHOUT A TENANT. Three ways, because each closes a gap the
// others leave: nothing but src/db.js can reach the database; the handle
// refuses a missing tenant; and a statement that does not pin tenant_id = ?1 is
// refused before it reaches D1. Then the property itself: one tenant cannot
// read or change another's cards through any route.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { tenantDb, pinsTenant, TenantError } from "../src/db.js";
import { handle } from "../src/index.js";
import { createCard } from "../src/cards.js";
import { database, d1, world } from "./helpers/d1.mjs";

const SRC = new URL("../src/", import.meta.url);

test("only src/db.js mentions the database binding", () => {
  for (const f of readdirSync(SRC).filter((n) => n.endsWith(".js") && n !== "db.js")) {
    const text = readFileSync(new URL(f, SRC), "utf8");
    assert.doesNotMatch(text, /\.DB\b|\bDB\s*:/, `${f} reaches the database without a tenant`);
    assert.doesNotMatch(text, /tenantDb\(/, `${f} builds its own handle; use dbFor`);
  }
});

test("a handle without a tenant cannot be made", () => {
  const db = d1(database());
  for (const bad of [undefined, null, "", " ", "Acme Co", "a", 7, {}]) {
    assert.throws(() => tenantDb(db, bad), TenantError, String(bad));
  }
});

test("every helper refuses a statement that does not pin tenant_id = ?1, before it reaches D1", async () => {
  let reached = 0;
  const db = tenantDb(d1(database(), { onPrepare: () => { reached++; } }), "northwind");
  const unpinned = [
    "SELECT * FROM cards",
    "SELECT * FROM cards WHERE id = ?1",
    "SELECT * FROM cards WHERE tenant_id = ?2",
    "UPDATE cards SET title = 'x'",
    "DELETE FROM cards WHERE id = ?2",
    "INSERT INTO cards (id, tenant_id, lane, title) VALUES (?2, ?1, 'needs', 'x')",
    "SELECT c.* FROM cards c JOIN card_log l ON l.card_id = c.id WHERE c.tenant_id = ?1",
    "SELECT * FROM cards WHERE tenant_id = ?1 OR id = ?2",
    "UPDATE cards SET title = 'x' WHERE tenant_id = ?1 OR 1 = 1",
  ];
  // A bracketed OR inside the tenant's own rows is fine: the search uses one.
  assert.equal(pinsTenant("SELECT * FROM cards WHERE tenant_id = ?1 AND (title LIKE ?2 OR ref LIKE ?2)"), true);
  for (const sql of unpinned) {
    assert.equal(pinsTenant(sql), false, sql);
    for (const call of [() => db.all(sql), () => db.first(sql), () => db.run(sql), () => db.batch([[sql]])]) {
      await assert.rejects(async () => call(), TenantError, sql);
    }
  }
  assert.equal(reached, 0, "an unpinned statement reached the database");
});

test("every statement the API actually runs pins its tenant", async () => {
  const { d } = world();
  const seen = [];
  const env = { DB: d1(d, { onPrepare: (sql) => seen.push(sql) }), DEV_AUTH: "1" };
  const call = (method, path, body) => handle(new Request(`https://brain.test${path}`, {
    method, headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam", "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  const made = await (await call("POST", "/api/cards", { title: "First" })).json();
  await call("GET", "/api/cards?lane=inbox&q=Fir");
  await call("GET", `/api/cards/${made.card.id}`);
  await call("PATCH", `/api/cards/${made.card.id}`, { if_version: 1, patch: { lane: "progress", owner: "claude", action: "Start" } });
  await call("POST", `/api/cards/${made.card.id}/log`, { text: "started" });
  await call("GET", "/api/export.json");
  await call("GET", "/api/export.md");
  const tenantRead = "SELECT id, name, created_at FROM tenants WHERE id = ?1";
  const others = seen.filter((s) => s !== tenantRead);
  assert.ok(others.length > 10, "the scenario ran almost nothing");
  for (const sql of others) assert.ok(pinsTenant(sql), sql);
});

test("one tenant cannot list, read, change or note another's card", async () => {
  const { d, env } = world();
  const mine = await createCard(tenantDb(env.DB, "northwind"), "sam", { title: "Northwind only", area: "crm" });
  const as = (tenant, method, path, body) => handle(new Request(`https://brain.test${path}`, {
    method, headers: { "x-brain-tenant": tenant, "x-brain-actor": "intruder", "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  }), env).catch((e) => ({ status: e.status }));
  assert.deepEqual((await (await as("acme", "GET", "/api/cards")).json()).cards, []);
  assert.equal((await as("acme", "GET", `/api/cards/${mine.id}`)).status, 404);
  assert.equal((await as("acme", "PATCH", `/api/cards/${mine.id}`, { if_version: 1, patch: { title: "mine now" } })).status, 404);
  assert.equal((await as("acme", "POST", `/api/cards/${mine.id}/log`, { text: "hello" })).status, 404);
  const exported = await (await as("acme", "GET", "/api/export.json")).json();
  assert.deepEqual(exported.cards, []);
  // And the same id is a different card in another tenant.
  await createCard(tenantDb(env.DB, "acme"), "acme-owner", { title: "Acme's own" }, { id: mine.id });
  assert.equal(d.prepare("SELECT title FROM cards WHERE tenant_id = 'northwind' AND id = ?").get(mine.id).title, "Northwind only");
  assert.equal(d.prepare("SELECT COUNT(*) n FROM card_log WHERE tenant_id = 'northwind'").get().n, 0);
});

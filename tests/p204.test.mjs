// P204 (card 4b6555ab, 7 Dec): values worked out from the database and kept a short while (db.kept: the idle counts of
// P195, the board list of P197, the oldest event of P200) were kept per D1 binding object. In production the Worker is
// evidently handed a new binding object on each request: the oldest event was read again on every watcher poll after
// it was kept. So nothing kept outlived its request. Now they are kept per tenant for the Worker's life, and a test's
// fresh database starts with none (forgetKept, called by tests/helpers/d1.mjs world()).
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb, forgetKept } from "../src/db.js";
import { world } from "./helpers/d1.mjs";

test("a new binding object for the same database still sees what was kept", () => {
  const { env } = world();
  const again = { prepare: (sql) => env.DB.prepare(sql), batch: (s) => env.DB.batch(s) };
  tenantDb(env.DB, "northwind").kept.set("x", 1);
  assert.equal(tenantDb(again, "northwind").kept.get("x"), 1);
});

test("each tenant keeps its own", () => {
  const { env } = world();
  tenantDb(env.DB, "northwind").kept.set("x", 1);
  assert.equal(tenantDb(env.DB, "acme").kept.get("x"), undefined);
});

test("forgetKept clears them, as a fresh test world does", () => {
  const { env } = world();
  tenantDb(env.DB, "northwind").kept.set("x", 1);
  forgetKept();
  assert.equal(tenantDb(env.DB, "northwind").kept.get("x"), undefined);
  tenantDb(env.DB, "northwind").kept.set("y", 2);
  world();
  assert.equal(tenantDb(env.DB, "northwind").kept.get("y"), undefined);
});

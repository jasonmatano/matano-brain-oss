// P198 (card 4b6555ab, 7 Dec): D1 was overloaded at 16:00 and again at 20:15, both times on PUT /api/clients. The CRM
// sends its whole client list again and again, and each send wrote every row, one statement after another. Now only a
// new or changed client is written, all in one batch, and a send that changes nothing writes nothing at all.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { syncClients, listClients } from "../src/clients.js";
import { world } from "./helpers/d1.mjs";

const crm = { name: "sam via CRM", kind: "assistant" };
const LIST = Array.from({ length: 40 }, (_, i) => ({ key: `firm${i}.com`, name: `Firm ${i}`, crm_domain: `firm${i}.com`, syncro_customer_id: i % 3 ? 1000 + i : null }));
const counted = (env) => {
  const db = tenantDb(env.DB, "northwind");
  const n = { run: 0, batch: 0, rows: 0 };
  return { n, db: { ...db, run: async (...a) => { if (/INTO clients/.test(a[0])) n.run++; return db.run(...a); }, batch: async (l) => { n.batch++; n.rows += l.length; return db.batch(l); } } };
};
const events = (d) => d.prepare("SELECT COUNT(*) AS n FROM events WHERE tenant_id = 'northwind' AND subject = 'clients'").get().n;

test("a first send writes every client in one batch, not one statement each", async () => {
  const { env } = world(); const { n, db } = counted(env);
  assert.deepEqual(await syncClients(db, crm, LIST), { clients: 40, changed: 40 });
  assert.equal(n.run, 0, "clients were written one statement at a time");
  assert.equal(n.batch, 1); assert.equal(n.rows, 40);
  assert.equal((await listClients(db)).length, 40);
});

test("the same list sent again writes nothing and records no event", async () => {
  const { d, env } = world(); const { n, db } = counted(env);
  await syncClients(db, crm, LIST);
  const before = events(d);
  n.batch = 0; n.rows = 0;
  assert.deepEqual(await syncClients(db, crm, LIST), { clients: 40, changed: 0 });
  assert.equal(n.batch, 0, "an unchanged list was written again");
  assert.equal(events(d), before);
});

test("only the clients that changed are written, and the change lands", async () => {
  const { env } = world(); const { n, db } = counted(env);
  await syncClients(db, crm, LIST);
  n.batch = 0; n.rows = 0;
  const next = LIST.map((c, i) => (i === 5 ? { ...c, name: "Renamed" } : i === 7 ? { ...c, syncro_customer_id: 99 } : c)).concat([{ key: "new.com", name: "New" }]);
  assert.deepEqual(await syncClients(db, crm, next), { clients: 41, changed: 3 });
  assert.equal(n.rows, 3);
  const all = new Map((await listClients(db)).map((c) => [c.key, c]));
  assert.equal(all.get("firm5.com").name, "Renamed");
  assert.equal(all.get("firm7.com").syncro_customer_id, 99);
  assert.equal(all.get("new.com").name, "New");
});

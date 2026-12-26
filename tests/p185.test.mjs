// P185: the first error kept by P184 (Engineer check_in, 6 Dec 05:00Z) was the watcher's /api/wake poll failing with
// "D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window." On the hour that poll also
// runs every sweep while the agents' scheduled check-ins land. A read changes nothing, so the handle now tries a read
// once more after a short wait when D1 says it is overloaded or lost its connection. A write is never repeated, and
// any other error is thrown at once.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { database, d1 } from "./helpers/d1.mjs";

// A D1 binding whose statements throw `message` on their first `fails` calls of all, first or run.
function flaky(message, fails) {
  const real = d1(database());
  let calls = 0;
  const wrap = (fn) => async () => { calls++; if (calls <= fails) throw new Error(message); return fn(); };
  return {
    calls: () => calls,
    prepare: (sql) => { const s = real.prepare(sql); const api = { bind: (...a) => { s.bind(...a); return api; }, all: wrap(s.all), first: wrap(s.first), run: wrap(s.run) }; return api; },
    batch: real.batch,
  };
}
const SQL = "SELECT COUNT(*) AS n FROM cards WHERE tenant_id = ?1";

for (const msg of ["D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window.", "D1_ERROR: Network connection lost."]) {
  test(`a read that fails once with "${msg.slice(10, 40)}" is tried again and answers`, async () => {
    const b = flaky(msg, 1), db = tenantDb(b, "northwind");
    assert.deepEqual(await db.all(SQL), [{ n: 0 }]);
    assert.equal(b.calls(), 2);
    const c = flaky(msg, 1);
    assert.deepEqual(await tenantDb(c, "northwind").first(SQL), { n: 0 });
    assert.equal(c.calls(), 2);
  });
}

// P187: one retry after 150ms was not enough. The overload error came back at 12:55Z on 6 Dec after both tries,
// since D1 counts load over a 10 second window. A read now waits 250ms, then 1.5s more, before it gives up.
test("a read that fails twice in a row is tried a third time and answers", async () => {
  const b = flaky("D1_ERROR: D1 DB is overloaded.", 2);
  assert.deepEqual(await tenantDb(b, "northwind").all(SQL), [{ n: 0 }]);
  assert.equal(b.calls(), 3);
});

test("a read that keeps failing is tried three times, then throws", async () => {
  const b = flaky("D1_ERROR: D1 DB is overloaded.", 5);
  const t = Date.now();
  await assert.rejects(tenantDb(b, "northwind").all(SQL), /overloaded/);
  assert.equal(b.calls(), 3);
  assert.ok(Date.now() - t >= 1700, "waits about 1.75s in all before giving up");
});

test("any other error is thrown at once, not tried again", async () => {
  const b = flaky("D1_ERROR: no such column: nope", 1);
  await assert.rejects(tenantDb(b, "northwind").all(SQL), /no such column/);
  assert.equal(b.calls(), 1);
});

test("a write is never repeated, even when D1 is overloaded", async () => {
  const b = flaky("D1_ERROR: D1 DB is overloaded.", 1);
  await assert.rejects(tenantDb(b, "northwind").run("UPDATE cards SET title = 'x' WHERE tenant_id = ?1"), /overloaded/);
  assert.equal(b.calls(), 1);
});

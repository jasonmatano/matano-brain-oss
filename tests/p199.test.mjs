// P199 (card 4b6555ab, 7 Dec): D1 was overloaded at 21:51 on GET /api/asks, in the one-row member read. That request
// was the victim: another request had used up the database's 10 second budget, and nothing said which. Now every
// request counts the rows D1 says it read (meta.rows_read). One that reads HEAVY_ROWS or more is kept in the errors
// table as "Heavy read", with its path (and, for /mcp, the tool) and the statements that read the most, so the next
// Engineer's check_in names the request to fix.
import test from "node:test";
import assert from "node:assert/strict";
import { respond } from "../src/index.js";
import { dbFor, metered } from "../src/db.js";
import { HEAVY_ROWS } from "../src/errors.js";
import { createToken } from "../src/tokens.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const person = { tenant: "northwind", actor: "sam@example.com", role: "owner" };
// The test binding, with D1's meta.rows_read: a statement that matches `heavy` says it read `rows` rows.
const reading = (env, heavy, rows) => {
  const inner = env.DB;
  const prepare = (sql) => {
    const st = inner.prepare(sql);
    const n = heavy.test(sql) ? rows : 1;
    const api = {
      bind: (...a) => { st.bind(...a); return api; },
      all: async () => ({ ...(await st.all()), meta: { rows_read: n } }),
      first: async () => st.first(),
      run: async () => { const r = await st.run(); return { ...r, meta: { ...r.meta, rows_read: n } }; },
      _run: () => st._run(),
    };
    return api;
  };
  return { ...env, ACCESS_TENANT: "northwind", DB: { prepare, batch: inner.batch } };
};
const heavyRows = (d) => d.prepare("SELECT method, path, message FROM errors WHERE message LIKE 'Heavy read%' ORDER BY id").all();
const get = (env, path) => respond(new Request("https://board.example.com" + path), env, { caller: async () => person });

test("a request that reads a lot is kept as a heavy read, naming its path and its biggest statement", async () => {
  const { d, env } = world();
  const r = await get(reading(env, /FROM asks WHERE tenant_id = \?1 AND state = 'open' ORDER BY/, HEAVY_ROWS + 5), "/api/asks");
  assert.equal(r.status, 200);
  const rows = heavyRows(d);
  assert.equal(rows.length, 1, JSON.stringify(rows));
  assert.equal(rows[0].method, "GET");
  assert.equal(rows[0].path, "/api/asks");
  assert.match(rows[0].message, new RegExp(`^Heavy read: ${HEAVY_ROWS + 5 + 4} rows in 5 statements`));
  assert.match(rows[0].message, new RegExp(`${HEAVY_ROWS + 5} SELECT \\* FROM asks`));
});

test("a light request keeps nothing", async () => {
  const { d, env } = world();
  assert.equal((await get(reading(env, /^$/, 0), "/api/asks")).status, 200);
  assert.equal(heavyRows(d).length, 0);
});

test("the same heavy path is kept once in a while, not on every call", async () => {
  const { d, env } = world();
  const e = reading(env, /FROM asks WHERE tenant_id = \?1 AND state = 'open' ORDER BY/, HEAVY_ROWS);
  await get(e, "/api/asks?a=1"); await get(e, "/api/asks?a=2"); await get(e, "/api/asks?a=3");
  assert.equal(heavyRows(d).length, 1);
});

test("a heavy /mcp call names the tool it ran", async () => {
  const { d, env } = world();
  d.prepare("INSERT INTO members (tenant_id, email, role) VALUES ('northwind', 'sam+claude@northwindit.com', 'assistant')").run();
  seedAgents(d, ["Claude"]);
  const token = (await createToken(dbFor(env, "northwind"), "sam+owner@northwindit.com", { email: "sam+claude@northwindit.com" })).token;
  const e = { ...reading(env, /FROM cards/, HEAVY_ROWS), DEV_AUTH: undefined };
  const r = await respond(new Request("https://board.example.com/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_cards", arguments: {} } }) }), e);
  assert.equal(r.status, 200);
  const rows = heavyRows(d);
  assert.equal(rows.length, 1, JSON.stringify(rows));
  assert.equal(rows[0].path, "/mcp list_cards");
});

test("a metered handle keeps the same short-lived cache as a plain one", () => {
  const { env } = world();
  assert.equal(dbFor(metered(env), "northwind").kept, dbFor(env, "northwind").kept);
});

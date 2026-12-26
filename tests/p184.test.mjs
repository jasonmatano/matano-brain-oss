// P184 (card 7fd9284b, Helper2 logs 18699 and 18848): opening /board twice on 5 Dec showed the bare JSON page
// {"error":"internal error"}, and a reload loaded the board. A page route only checks who is signed in, so the throw was
// the sign-in check (the Access keys fetch or the member read) failing once on a fresh Worker. Now a page tries that
// check a second time before giving up, a person never sees raw JSON (P104), and every unexpected error is kept in
// the errors table, so an Engineer's check_in shows when and where it happened and what was thrown.
import test from "node:test";
import assert from "node:assert/strict";
import { respond } from "../src/index.js";
import { tenantDb } from "../src/db.js";
import { checkIn } from "../src/work.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const person = { tenant: "northwind", actor: "sam@example.com", role: "owner" };
const flaky = (fails) => { let n = 0; return async () => { if (n++ < fails) throw new Error("D1_ERROR: Network connection lost."); return person; }; };
const get = (env, path, caller, headers = { accept: "text/html" }) => respond(new Request("https://board.example.com" + path, { headers }), env, { caller });
const errors = (d) => d.prepare("SELECT tenant_id, method, path, message FROM errors ORDER BY id").all();

test("a page whose sign-in check fails once tries again and opens the board", async () => {
  const { env } = world();
  env.ACCESS_TENANT = "northwind";
  const r = await get(env, "/board", flaky(1));
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<script src="\/board\.js">/);
});

test("a page whose sign-in check keeps failing shows a page that reloads itself, never raw JSON, and keeps the error", async () => {
  const { d, env } = world();
  env.ACCESS_TENANT = "northwind";
  const r = await get(env, "/board", flaky(5));
  assert.equal(r.status, 503);
  assert.match(r.headers.get("content-type"), /text\/html/);
  const page = await r.text();
  assert.doesNotMatch(page, /"error"/);
  assert.match(page, /http-equiv="refresh"/);
  assert.match(page, /href="\/board"/);
  assert.deepEqual(errors(d).map((e) => ({ ...e })), [{ tenant_id: "northwind", method: "GET", path: "/board", message: "Error: D1_ERROR: Network connection lost." }]);
});

test("an API error still answers JSON, and is kept without its query string", async () => {
  const { d, env } = world();
  env.ACCESS_TENANT = "northwind";
  const r = await get(env, "/api/cards?token=secret", async () => { throw new TypeError("fetch failed"); }, {});
  assert.equal(r.status, 500);
  assert.deepEqual(await r.json(), { error: "internal error" });
  const rows = errors(d);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].path, "/api/cards");
  assert.doesNotMatch(JSON.stringify(rows), /secret/);
});

test("a refusal (401, 403, 404) is not an error and is not kept", async () => {
  const { d, env } = world();
  env.ACCESS_TENANT = "northwind";
  assert.equal((await get(env, "/nowhere", flaky(0))).status, 404);
  assert.equal(errors(d).length, 0);
});

test("an Engineer's check_in lists the errors of the last day; other agents do not get them", async () => {
  const { d, env } = world();
  env.ACCESS_TENANT = "northwind";
  seedAgents(d, ["Builder", "Seller"]);
  d.prepare("UPDATE agents SET roles_json = '[\"Engineer\"]' WHERE name = 'Builder'").run();
  await get(env, "/board", flaky(5));
  d.prepare("INSERT INTO errors (tenant_id, method, path, message, at) VALUES ('northwind', 'GET', '/old', 'Error: old', datetime('now', '-2 days'))").run();
  const db = tenantDb(env.DB, "northwind");
  const b = await checkIn(db, { name: "sam via Claude", kind: "assistant", agent: "Builder" }, "Builder");
  assert.deepEqual((b.errors || []).map((e) => e.path), ["/board"]);
  assert.match(b.errors[0].at, /^\d{4}-\d\d-\d\d /);
  const s = await checkIn(db, { name: "sam via Claude", kind: "assistant", agent: "Seller" }, "Seller");
  assert.equal(s.errors, undefined);
});

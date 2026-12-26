// P130 (card 9fb04b4f, Helper2's live check 3 Dec): pages took 10 to 12 seconds to fill. Every API answer now says how long
// the Worker took (Server-Timing, seen in the browser's Network panel), and the board asks for its cards while it is
// still learning who is signed in, instead of after.
import test from "node:test";
import assert from "node:assert/strict";
import { respond } from "../src/index.js";
import { BOARD_JS } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

test("an API answer carries Server-Timing with the Worker's time", async () => {
  const { env } = world();
  const r = await respond(new Request("https://brain.test/api/cards", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com" } }), env);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("server-timing") || "", /^worker;dur=\d+(\.\d+)?$/);
  const e = await respond(new Request("https://brain.test/api/nope", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com" } }), env);
  assert.match(e.headers.get("server-timing") || "", /^worker;dur=/);
});

test("the board starts loading its cards before /api/me answers", () => {
  const boot = BOARD_JS.slice(BOARD_JS.lastIndexOf("(async () => {"));
  assert.match(boot, /if \(view\(\) === "board"\) early = api\("\/api\/cards\?limit=1000&slim=1"\)\.catch\(\(\) => \(\{ ok: false, data: \{\} \}\)\);\s*try \{ me = \(await api\("\/api\/me"\)\)\.data; \}/);
  const load = BOARD_JS.slice(BOARD_JS.indexOf("async function load("), BOARD_JS.indexOf("async function load(") + 600);
  assert.match(load, /const r = await \(!q && early \? early : api\(/);
});

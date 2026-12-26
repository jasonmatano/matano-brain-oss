// P104, from the 3 Dec audit (card 9fb04b4f): the board refreshes itself (backend 3, feb74212), /inbox and every
// lane have a real address (backend 4, cc34ab90), and no person ever sees a raw JSON error page.
import test from "node:test";
import assert from "node:assert/strict";
import { respond } from "../src/index.js";
import { BOARD_JS } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

const as = { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com", accept: "text/html" } };

test("/inbox and /lanes/<lane> are the board, focused on that lane", async () => {
  const { env } = world();
  for (const p of ["/inbox", "/lanes/inbox", "/lanes/parked", "/lanes/done"]) {
    const r = await respond(new Request("https://brain.test" + p, as), env);
    assert.equal(r.status, 200, p);
    assert.match(await r.text(), /<script src="\/board\.js"><\/script>/, p);
  }
  new Function(BOARD_JS);
  assert.match(BOARD_JS, /p === "\/inbox"/);
  assert.match(BOARD_JS, /function focusLane\(/);
});

test("an address that does not exist is a readable page for a browser, and JSON only for the API", async () => {
  const { env } = world();
  const page = await respond(new Request("https://brain.test/no-such-page", as), env);
  assert.equal(page.status, 404);
  assert.match(page.headers.get("content-type"), /text\/html/);
  const html = await page.text();
  assert.doesNotMatch(html, /"error"/);
  assert.match(html, /href="\/"/, "it links back to the board");
  const api = await respond(new Request("https://brain.test/api/nope", { headers: { ...as.headers, accept: "application/json" } }), env);
  assert.equal(api.status, 404);
  assert.match(api.headers.get("content-type"), /json/);
});

test("the board reads itself again every 30 seconds while it is open, and never redraws under typing or a drag", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("async function refreshBoard("), BOARD_JS.indexOf("setInterval(refreshBoard"));
  assert.ok(fn.length > 50, "no refreshBoard");
  assert.match(fn, /view\(\) !== "board"/);
  assert.match(fn, /typing\(\)/);
  assert.match(fn, /\.dragging/);
  assert.match(fn, /scrollTo/);
  assert.match(BOARD_JS, /setInterval\(refreshBoard, BOARD_CHECK_MS\)/);
});

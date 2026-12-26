// P145 (card 2c75be9e, second brain) became Recap in P237: the page at /week now shows any day or week, not only
// the last seven days. tests/p237.test.mjs holds the recap itself; this keeps the route, nav and title.
import test from "node:test";
import assert from "node:assert/strict";
import { respond } from "../src/index.js";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

test("the Worker serves /week, and the nav, title and route know it as Recap", async () => {
  const { env } = world();
  const h = { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com", accept: "text/html" };
  assert.equal((await respond(new Request("https://brain.test/week", { headers: h }), env)).status, 200);
  assert.match(BOARD_HTML, /<a (class="[a-z0-9 ]+" )?href="\/week" data-v="week">Recap<\/a>/);
  assert.doesNotMatch(BOARD_HTML, />This week<\/a>/);
  assert.match(BOARD_JS, /week: "Recap"/);
  assert.match(BOARD_JS, /if \(v === "week"\) return drawWeek\(\);/);
});

// P213 (card 7fd9284b, 8 Dec): Helper2 could not check the board at 390px, so it was checked here with Playwright. Ordinary
// text fits, but a Today line holding a long unbroken string (a URL, a commit, an id) widened the grid's one column
// and pushed the board and lane pages 20px past a 390px screen. Each line may break anywhere and the column may shrink.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML } from "../src/board.js";

test("a Today line with a long unbroken string wraps instead of widening the page", () => {
  const rules = [...BOARD_HTML.matchAll(/\.todaylist li\{([^}]*)\}/g)].map((m) => m[1]).join(";");
  assert.match(rules, /min-width:0/, "the grid item can still grow past the column");
  assert.match(rules, /overflow-wrap:anywhere/, "a long string does not break");
});

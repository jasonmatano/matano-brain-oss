// P131 (card 9fb04b4f, mockup v6): the Board's Needs you lane is one line per thing waiting on the person, with big
// Approve and Deny right on the line for an approval, and the lane row under the header is chips named All lanes.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

test("the Board reads the open asks with its cards", () => {
  assert.match(BOARD_JS, /let boardAsks = \[\];/);
  assert.match(BOARD_JS, /const asksP = !q && view\(\) === "board" \? api\("\/api\/asks"\)/);
  assert.match(BOARD_JS, /boardAsks = asks;/);
});

test("Needs you draws one line per ask, then its cards with no ask", () => {
  assert.match(BOARD_JS, /function needRows\(mine, shownIds\)/);
  assert.match(BOARD_JS, /lane === "needs" \? needRows\(mine, shownIds\)/);
  assert.match(BOARD_JS, /class: "needrow"/);
  assert.match(BOARD_JS, /if \(!asked\.has\(c\.id\)\)/);
});

test("an approval answers on its line with Approve and Deny", () => {
  assert.match(BOARD_JS, /class: "needyes", text: x\.merge \? "Approve and merge" : "Approve", onclick: \(\) => answerRow\(x, \{ approve: true \}, yes\)/);
  assert.match(BOARD_JS, /class: "needno", text: "Deny", "aria-expanded": /);
  assert.match(BOARD_JS, /openNeeds\.has\("deny-" \+ x\.id\)\) list\.append\(denyHere\(x\)\)/);
  assert.match(BOARD_JS, /api\("\/api\/asks\/" \+ encodeURIComponent\(x\.id\) \+ "\/answer", \{ method: "POST", body \}\)/);
  // Anything that is not a yes or no unfolds in place on the board (P189, it used to open the ask's own page).
  assert.match(BOARD_JS, /act\.append\(unfold\("ask-" \+ x\.id, x\.kind === "decision" \? "Decide" : "Open"\)\)/);
});

test("the lane row is one picker named for its lanes, not tiles named Jump to a status (P168)", () => {
  assert.match(BOARD_HTML, /<select id="lanepick" aria-label="Lane">/);
  assert.doesNotMatch(BOARD_HTML, /Jump to a status/);
});

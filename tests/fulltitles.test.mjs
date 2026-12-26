// P123 (card 9fb04b4f, audit item 6): card titles were cut off at three lines on the board. A title now shows whole,
// and a next step cut at three lines carries its full text on hover; the card's page has all of it.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS, BOARD_HTML } from "../src/board.js";

test("a card tile shows its whole title, and the full next step on hover", () => {
  const rule = BOARD_HTML.match(/\.ctitle\{[^}]*\}/)[0];
  assert.doesNotMatch(rule, /line-clamp|overflow:hidden/);
  assert.match(BOARD_HTML, /\.cnext\{[^}]*-webkit-line-clamp:3/);
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function cardNode(c) {"), BOARD_JS.indexOf("function render() {"));
  assert.match(fn, /el\("div", \{ class: "cnext", text: line, title: line \}\)/);
});

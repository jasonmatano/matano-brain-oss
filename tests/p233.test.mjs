// P233 (card 7fd9284b, Helper log 26374): on My queue a card's grey summary line was cut to one line with an
// ellipsis, so a long one could not be read. It now wraps to two lines before it is cut, and the whole summary shows
// on hover; Open shows the card.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.search(new RegExp("(async )?function " + name + "\\("))); return s.slice(0, s.indexOf("\n}\n") + 2); };

test("a card's summary on My queue wraps to two lines, and the whole of it shows on hover", () => {
  const css = (BOARD_HTML.match(/\.scard \.ssum\{[^}]*\}/) || [""])[0];
  assert.doesNotMatch(css, /white-space:nowrap/, "the summary is cut to one line");
  assert.match(css, /display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden/);
  assert.match(fn("stdCard"), /el\("span", \{ class: "ssum", text: sum, title: sum \}\)/);
});

// P137 (card 9fb04b4f, Helper2's top layout change 1): Needs you is the first thing Sam sees. On the Board its list
// sits in the header right under the headline, above Today so far and the capture box. With nothing waiting, the
// headline says so and no empty list is drawn there.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

test("the Needs you list sits under the headline", () => {
  // Since P168 (Sam's approved layout, Helper2 log 17644 point 2) the capture box and the two pickers come first, so
  // the box to type in is never pushed down by the list; the Needs you list follows them.
  assert.match(BOARD_HTML, /<p id="headline" aria-live="polite"><\/p><p id="counts"><\/p><div id="watchbar" hidden><\/div>\n<div id="boardcap"><\/div>\n<div id="tiles" class="pickers"[^]*?<\/div><div id="needsdeck"><\/div>/);
  assert.match(BOARD_JS, /const deck = \$\("#needsdeck"\); clear\(deck\);/);
  assert.match(BOARD_JS, /if \(lane === "needs"\) \{ if \(count\) deck\.append\(sec\); continue; \}/);
});

test("in the header the rows keep dark text on their light card, and no card grid repeats them", () => {
  assert.match(BOARD_HTML, /\.needrow\{[^}]*background:var\(--card\);color:var\(--ink\)\}/);
  assert.match(BOARD_HTML, /\.needno\{background:transparent;color:var\(--ink\)/);
  assert.match(BOARD_JS, /if \(!rows\) for \(const c of mine\.slice\(0, lim\)\) grid\.append\(cardNode\(c\)\);/);
});

test("what a row unfolds to has dark text of its own, not the header's white", () => {
  // The header's text is white. A light box in it that sets no color of its own draws white words on white, so the
  // question and its steps could only be read by selecting them (light mode, 26 Dec).
  const rule = (name) => (BOARD_HTML.match(new RegExp("(?:^|[}\\n])\\." + name + "\\{([^}]*)\\}")) || [])[1] || "";
  for (const name of ["needrow", "needmore", "qitem"]) {
    assert.match(rule(name), /(?:^|;)background:var\(--card\)/, name + " is a light box");
    assert.match(rule(name), /(?:^|;)color:var\(--ink\)/, name + " sets its own text color");
  }
});

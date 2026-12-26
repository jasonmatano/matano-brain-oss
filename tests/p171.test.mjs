// P171 (card 7fd9284b, Helper2 logs 17738 and 17746): on the Board the capture box is narrower, and the last chip was cut
// to "Pers" even at desktop width. The kind dropdown now takes over wherever the chips do not fit, at any width.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.search(new RegExp("(async )?function " + name + "\\("))); return s.slice(0, s.indexOf("\n}\n") + 2); };

test("the capture row measures its chips and switches to the dropdown when they do not fit", () => {
  const c = fn("captureBox");
  assert.match(c, /const fit = \(\) => \{ const others = \[pick\.btn, pick\.rec, send\]\.filter\(\(e\) => !e\.hidden\)\.reduce\(\(w, e\) => w \+ e\.offsetWidth \+ 8, 0\); row\.classList\.toggle\("tight", chips\.scrollWidth > row\.clientWidth - others\); \};/);
  assert.match(c, /new ResizeObserver\(fit\)\.observe\(row\)/);
});

test("a tight row hides the chips but keeps them measurable, and shows the dropdown", () => {
  assert.match(BOARD_HTML, /\.caprow\.tight \.kinds\{position:absolute;visibility:hidden;pointer-events:none\}\.caprow\.tight \.kindsel\{display:block;/);
  assert.match(BOARD_HTML, /\.caprow\{display:flex;[^}]*position:relative/);
});

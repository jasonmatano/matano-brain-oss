// P169 (card 7fd9284b, Sam approved the layout 4 Dec; Helper2 log 17644 point 8: "Hub and Board share one layout
// system so they read as one product, not two apps"): the Board files through the same capture box as My queue and
// the Hub, instead of its own Add card form.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.search(new RegExp("(async )?function " + name + "\\("))); return s.slice(0, s.indexOf("\n}\n") + 2); };

test("the Board's old Add card form is gone, and a slot for the shared capture box takes its place", () => {
  assert.doesNotMatch(BOARD_HTML, /<form id="compose">/);
  assert.doesNotMatch(BOARD_JS, /\$\("#compose"\)/);
  assert.match(BOARD_HTML, /<div id="watchbar" hidden><\/div>\n<div id="boardcap"><\/div>\n<div id="tiles" class="pickers"/);
});

test("the Board draws the shared capture box once, and reloads after something is filed", () => {
  assert.match(fn("render"), /if \(!\$\("#boardcap"\)\.firstChild\) \$\("#boardcap"\)\.append\(captureBox\(\{ onDone: \(\) => load\(\) \}\)\);/);
});

test("n and the welcome's Write it go to the capture box on the page", () => {
  assert.match(BOARD_JS, /function focusCapture\(\) \{ const t = document\.querySelector\("#boardcap textarea, #page \.capture textarea"\); if \(t\) t\.focus\(\); \}/);
  assert.match(BOARD_JS, /if \(e\.key === "n"\) \{ e\.preventDefault\(\); focusCapture\(\); \}/);
  assert.match(fn("welcome"), /text: "Write it", onclick: focusCapture/);
});

test("in the dark header the box keeps dark text, so its + and labels show", () => {
  assert.match(BOARD_HTML, /#boardcap \.capture\{margin:8px 0;color:var\(--ink\);border-radius:14px\}/);
});

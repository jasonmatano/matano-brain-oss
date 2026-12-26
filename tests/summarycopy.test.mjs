// P115: a bold one-line summary of what was done on each card tile, and bigger, clearer copy boxes (Dec 3 review).
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

test("a card tile shows its summary as one bold line, and a copy box says Copied clearly", () => {
  new Function(BOARD_JS);
  assert.match(BOARD_JS, /c\.summary \? el\("div", \{ class: "csum", text: String\(c\.summary\)\.split\("\\n"\)\[0\]/);
  assert.match(BOARD_HTML, /\.csum\{font-weight:700[^}]*text-overflow:ellipsis\}/);
  assert.match(BOARD_HTML, /\.code \.copy\{font-size:13px;font-weight:700/);
  assert.match(BOARD_JS, /b\.textContent = "Copied"; b\.classList\.add\("done"\); toast\("Copied"\)/);
});

test("avatars are dark navy with white initials, one color for everyone", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function avatar("), BOARD_JS.indexOf("function theme("));
  assert.doesNotMatch(fn, /hsl\(/);
  assert.match(BOARD_HTML, /\.av\{[^}]*background:var\(--navy\)/);
});

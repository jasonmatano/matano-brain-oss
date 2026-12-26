// P162, card 7fd9284b. Safari on an iPhone zooms the page in when you tap a field whose text is under 16px, and
// stays zoomed after, so the whole page looks cut off at the right edge. That matches Sam's screenshots, which
// Chromium never reproduced. Nearly every field on the board was 12 to 15px. On a phone every field is 16px.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML } from "../src/board.js";

const css = BOARD_HTML.slice(0, BOARD_HTML.indexOf("</style>"));

test("on a phone every field is at least 16px, so tapping one never zooms the page past the edge", () => {
  const i = css.lastIndexOf("/* P162 no focus zoom */");
  assert.ok(i > 0, "the P162 block is there");
  const block = css.slice(css.lastIndexOf("@media", i), css.indexOf("}}", i) + 2);
  assert.match(block, /^@media \(max-width:760px\)\{/);
  assert.match(block, /input,select,textarea\{font-size:16px!important\}/);
  assert.ok(i > css.lastIndexOf("font-size:15px"), "it comes after every smaller field size, so it wins");
});

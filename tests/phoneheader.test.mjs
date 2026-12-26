// P114: on a phone the header is quiet: views in one scrolling row, tools behind More (Sam's Dec 3 review).
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

test("the tools sit behind a More button on small screens, and the views scroll in one row", () => {
  new Function(BOARD_JS);
  assert.match(BOARD_HTML, /id="more-btn" aria-expanded="false" aria-controls="tools">More<\/button><div class="tools" id="tools"><nav id="morenav"[^]*<\/nav><button class="ghost" id="theme-btn"/);
  assert.match(BOARD_HTML, /@media \(max-width:760px\)\{#more-btn\{display:inline-block/);
  assert.match(BOARD_HTML, /#nav\{flex-wrap:nowrap;overflow-x:auto/);
  assert.match(BOARD_JS, /\$\("#more-btn"\)\.addEventListener\("click"/);
});

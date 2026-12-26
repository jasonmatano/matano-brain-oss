// P141 (card 9fb04b4f, Helper2's live check): an area chip's name never breaks or clips; the row wraps whole chips.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML } from "../src/board.js";

// Since P168 the areas are one picker, so a name can no longer break or clip in a row of chips.
test("the areas are one picker, not a row of chips", () => {
  assert.match(BOARD_HTML, /<select id="areapick" aria-label="Area"><\/select>/);
  assert.doesNotMatch(BOARD_HTML, /\.areachip\{/);
});

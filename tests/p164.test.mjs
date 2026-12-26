// P164 (card 7fd9284b, Helper2 log 17620): the board search placeholder was cut off ("Search card titles, summ...").
// It is short enough to show in full, and the full meaning stays in the label and the tooltip.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML } from "../src/board.js";

test("the search box placeholder is short and the full meaning is in its label and title", () => {
  const tag = BOARD_HTML.match(/<input id="q"[^>]*>/)[0];
  const ph = tag.match(/placeholder="([^"]*)"/)[1];
  assert.ok(ph.length <= 16, "placeholder too long to show in full: " + ph);
  assert.match(ph, /^Search cards/);
  assert.match(tag, /aria-label="Search card titles, summaries and notes"/);
  assert.match(tag, /title="Search card titles, summaries and notes\. Press \/ to jump here"/);
});

// P219 (card 7fd9284b, Helper2's overnight watch 11 Dec, 23150 and 23163): on board cards the area tag was cut to 14
// characters ("Northwind Digi...") and a long talk pill ("Helper2 -> Codex Gallery Site iOS Development") ran past the
// card's right edge, because both refused to wrap. The tags row already wraps, so each tag and pill in it may now
// wrap inside the card instead of being cut or clipped.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML } from "../src/board.js";

const rule = (sel) => [...BOARD_HTML.matchAll(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\{([^}]*)\\}", "g"))].map((m) => m[1]).join(";");

test("a card's area tag shows its whole name", () => {
  const tagc = rule(".tagc");
  assert.doesNotMatch(tagc, /max-width:14ch/, "the area is cut at 14 characters");
  assert.doesNotMatch(tagc, /text-overflow:ellipsis/, "the area ends in an ellipsis");
  assert.match(tagc, /overflow-wrap:anywhere/, "a long area cannot wrap");
});

test("a pill in a card's tags row wraps inside the card", () => {
  const p = rule(".ctop .pill");
  assert.match(p, /white-space:normal/, "the pill stays on one line and runs past the card");
  assert.match(p, /overflow-wrap:anywhere/, "a long name cannot break");
  assert.match(p, /max-width:100%/, "the pill can be wider than the card");
});

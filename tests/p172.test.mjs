// P172 (card 7fd9284b, Helper log 17749 asked for the 390px measurements): measuring /queue at 390px found the
// page scrolled sideways by 17px. A card foot's time ("24 days ago") shrank below its own text and spilled out of
// the card, because the long owner name beside it took the room. The time keeps its width; the name takes the ellipsis.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

test("a card foot's time never shrinks, so a long owner name cannot push it past the card edge", () => {
  const css = BOARD_HTML.slice(0, BOARD_HTML.indexOf("</style>"));
  assert.match(css, /\.cfoot \.ago\{[^}]*flex:none[^}]*\}/);
  assert.match(css, /\.cfoot \.name\{[^}]*overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0/);
});

test("on Get clients, a long owner name ends in an ellipsis and the time keeps its width", () => {
  const css = BOARD_HTML.slice(0, BOARD_HTML.indexOf("</style>"));
  assert.match(BOARD_JS, /el\("div", \{ class: "gwho" \}, avatar\(c\.owner\), el\("span", \{ class: "name", text: c\.owner \|\| "Nobody yet" \}\), el\("span", \{ class: "ago", text: ago\(/);
  assert.match(css, /\.grow \.gwho\{[^}]*white-space:nowrap;min-width:0\}/);
  assert.match(css, /\.grow \.gwho \.name\{overflow:hidden;text-overflow:ellipsis;min-width:0\}\.grow \.gwho \.ago\{flex:none\}/);
});

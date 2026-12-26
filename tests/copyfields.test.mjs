// P139 (card 9fb04b4f, Helper2's top layout change 3): anything Sam needs to paste elsewhere is one tap. A card's
// page has Copy beside its own link, its Reference and each of its links. Code and commands kept their big copy
// boxes from P115.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

test("copy buttons sit beside the card's link, its reference and each link", () => {
  assert.match(BOARD_JS, /function copyBtn\(get, what, text = "Copy"\)/);
  assert.match(BOARD_JS, /copyBtn\(\(\) => location\.origin \+ "\/cards\/" \+ encodeURIComponent\(c\.id\), "this card's link", "Copy link"\)/);
  assert.match(BOARD_JS, /key === "ref" \? copyBtn\(\(\) => input\.value\.trim\(\), "the reference"\) : null/);
  assert.match(BOARD_JS, /copyBtn\(l\.url, "link " \+ name\)/);
  assert.match(BOARD_HTML, /\.copyf\{/);
});

// P214 (card 7fd9284b, Helper2 log 21376, 9 Dec): the board's Needs you counts disagreed. The headline and the lane
// picker counted only cards in the Needs you lane, while the Needs you lane head, My queue and the tab badge counted
// every card with an open ask too. A card moved to Ready with its ask still open showed 13 on the lane and 12 in the
// headline. Every Needs you count now comes from one function. P234 (14 Dec) made that function count open requests
// rather than cards (needIds became needCount); the rule here, one function for every count, still holds.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

const between = (a, b) => BOARD_JS.slice(BOARD_JS.indexOf(a), BOARD_JS.indexOf(b, BOARD_JS.indexOf(a)));

test("a card in Ready with an open ask still counts, and a Needs you card with no ask counts once", () => {
  const needCount = new Function(between("const needCount", "\n") + "; return needCount;")();
  const cards = [{ id: "a", lane: "needs" }, { id: "b", lane: "queued" }, { id: "c", lane: "progress" }, { id: "d", lane: "needs" }];
  const asks = [{ card_id: "a" }, { card_id: "a" }, { card_id: "b" }];
  assert.equal(needCount(cards, asks), 4, "the ask on a card in Ready was left out, or card a was counted again beside its asks");
  assert.equal(needCount(cards, []), 2);
  // In a search, an ask counts only when its card is in the results, as the lane shows it.
  assert.equal(needCount(cards, [{ card_id: "z" }], new Set(["a", "d"])), 2);
});

test("the headline, the lane picker and the tab badge use that count, not the lane alone", () => {
  const laneOnly = /cards\.filter\(\(c\) => c\.lane === "needs"\)\.length/;
  for (const [name, from, to] of [["headline", "function headline()", "function counts()"], ["lane picker", "function tiles()", "const areaKey"], ["load", "async function load(", "// Whether nudges"]]) {
    const src = between(from, to);
    assert.doesNotMatch(src, laneOnly, name + " still counts only the Needs you lane");
    assert.match(src, /needCount\(/, name + " does not use needCount");
  }
});

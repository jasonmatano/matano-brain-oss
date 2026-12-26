// P119 (card 9fb04b4f, audit item 7): Pend, Pending and Parked sounded alike and were defined nowhere a person looks.
// The board now says Snooze for putting a card aside until a time, and each lane says plainly what it means.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS, BOARD_HTML } from "../src/board.js";

const lanes = () => new Function(BOARD_JS.slice(BOARD_JS.indexOf("const LANES ="), BOARD_JS.indexOf("const LANE_NAME")) + "return LANES;")();

test("putting a card aside until a time is called Snooze, and the lane is Snoozed", () => {
  const L = Object.fromEntries(lanes().map((l) => [l[0], l]));
  assert.equal(L.pending[1], "Snoozed");
  assert.match(L.pending[2], /until a time you picked/);
  assert.match(BOARD_HTML, /data-v="pending">Snoozed</);
  assert.doesNotMatch(BOARD_JS, /text: "Pend"|"Pend until|"Pending until|vhead\("Pending"/);
  assert.match(BOARD_JS, /text: "Snooze", title: "Put this aside until a time you pick/);
});

test("Parked and Backlog say how they differ from Snoozed", () => {
  const L = Object.fromEntries(lanes().map((l) => [l[0], l]));
  assert.match(L.parked[2], /someone or something outside/);
  assert.match(L.parked[2], /review day/);
  assert.match(L.backlog[2], /Nobody is on these/);
});

test("typing snooze in the comment box offers the picker, as pend did", () => {
  const from = BOARD_JS.indexOf("function pendSuggest(");
  const fn = new Function(BOARD_JS.slice(from, BOARD_JS.indexOf("const fmtWhen", from)) + "return pendSuggest;")();
  assert.equal(fn("snooze till monday"), "monday");
  assert.equal(fn("pend until tomorrow"), "tomorrow");
  assert.equal(fn("suspend it"), null);
});

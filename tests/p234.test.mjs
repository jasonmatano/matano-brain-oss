// P234 (Sam, 14 Dec, on brain.northwindit.com/queue): "This is not showing the correct number of open requests at
// all." My queue said 10 while 65 requests were open, because every count was the number of cards waiting on him
// (P103, P149, P214), and one spec site card alone held 54 of them. Every Needs you count is now the number of open
// requests: each open ask once, plus each card in Needs you that has no ask.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS, BOARD_HTML } from "../src/board.js";

const between = (a, b) => BOARD_JS.slice(BOARD_JS.indexOf(a), BOARD_JS.indexOf(b, BOARD_JS.indexOf(a)));
const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("function " + name + "(")); return s.slice(0, s.indexOf("\n}\n") + 2); };

test("the count is one per open request, plus each card in Needs you with no request", () => {
  const needCount = new Function(between("const needCount", "\n") + "; return needCount;")();
  const cards = [{ id: "a", lane: "needs" }, { id: "b", lane: "queued" }, { id: "c", lane: "progress" }, { id: "d", lane: "needs" }];
  // Today's shape: one card with many requests and others with one each.
  const many = Array.from({ length: 54 }, () => ({ card_id: "a" }));
  assert.equal(needCount(cards, [...many, { card_id: "b" }]), 54 + 1 + 1, "requests were counted per card, or the card in Needs you with no request was left out");
  assert.equal(needCount(cards, [{ card_id: "a" }, { card_id: "a" }]), 3, "two requests on one card counted once, or a card with a request counted again on its own");
  assert.equal(needCount(cards, []), 2);
  // In a search, a request counts only when its card is in the results, as the lane shows it.
  assert.equal(needCount(cards, [{ card_id: "z" }, { card_id: "a" }], new Set(["a", "d"])), 2);
});

test("the badge, the headline, the lane picker, the Needs you lane and My queue all use that count", () => {
  for (const [name, src] of [["load", between("async function load(", "// Whether nudges")], ["headline", fn("headline")], ["lane picker", fn("tiles")]]) {
    assert.doesNotMatch(src, /needIds\(/, name + " still counts cards");
    assert.match(src, /needCount\(/, name + " does not use needCount");
  }
  assert.match(fn("headline"), /" requests need you\."/);
  assert.doesNotMatch(fn("headline"), /cards need you/);
  const rows = fn("needRows");
  assert.match(rows, /dataset\.count = /);
  assert.doesNotMatch(rows, /dataset\.cards/);
  assert.match(BOARD_JS, /count = rows \? Number\(rows\.dataset\.count\)/);
  const w = between("async function watchQueue(", "setInterval(watchQueue");
  assert.match(w, /const n = needCount\(cards, asks\)/);
  const p = fn("paintQueue");
  assert.match(p, /const open = asks\.length \+ vague\.length/);
  assert.match(p, /\$\("#queue-n"\)\.textContent = open/);
  assert.match(p, /needs: open/);
  new Function(BOARD_JS);
});

test("the Needs you lane says how many requests it holds when drawn", () => {
  // Run needRows with a stub DOM: three requests on one card and a card with none make 4, not 2.
  const els = [];
  const el = (tag, attrs = {}, ...kids) => { const n = { tag, attrs, kids, dataset: {}, append(...k) { kids.push(...k); } }; els.push(n); return n; };
  const needRows = new Function("el", "link", "unfold", "openNeeds", "boardAsks", "askHere", "answerRow", fn("needRows") + "\nreturn needRows;")(
    el, () => ({}), () => ({}), new Set(), [{ id: "1", card_id: "a", kind: "decision", text: "x" }, { id: "2", card_id: "a", kind: "action", text: "y" }, { id: "3", card_id: "a", kind: "decision", text: "z" }], () => ({}), () => {});
  const list = needRows([{ id: "a", lane: "needs" }, { id: "d", lane: "needs", action: "Do it" }], null);
  assert.equal(list.dataset.count, "4");
});

// Sam, same day: "Have a way to sort or expand and collapse if it's all one card. Make sure that they run
// individually." Requests on one card fold under one header with their count, opened and closed with a tap; each
// request inside keeps its own answer buttons, so each is answered on its own.
test("My queue groups a card's requests under one header that opens and closes, each still its own ask", () => {
  const g = fn("queueGroups");
  // Order kept, one group per card, in the order the server sent them (most urgent first).
  const groups = new Function(g + "\nreturn queueGroups;")()([{ id: 1, card_id: "a" }, { id: 2, card_id: "b" }, { id: 3, card_id: "a" }, { id: 4, card_id: "a" }]);
  assert.deepEqual(groups.map((x) => [x.card_id, x.asks.map((a) => a.id)]), [["a", [1, 3, 4]], ["b", [2]]]);
  const p = fn("paintQueue");
  assert.match(p, /queueGroups\(asks\)/);
  assert.match(p, /if \(grp\.asks\.length === 1\)/, "a single request should show as it always has, with no header");
  assert.match(p, /class: "qgroup"/);
  assert.match(p, /"aria-expanded": String\(open\)/);
  assert.match(p, /grp\.asks\.length \+ " requests"/);
  // Each request in an open group is drawn by askNode, which carries its own buttons and answers one ask.
  assert.match(p, /for \(const x of grp\.asks\) page\.append\(askNode\(x, \+\+n, drawQueue\)\)/);
  // Big groups start closed, and a tap is remembered across the queue's own redraws.
  assert.match(BOARD_JS, /const QUEUE_FOLD_AT = \d+/);
  assert.match(p, /queueOpen\.has\(grp\.card_id\)/);
  assert.match(BOARD_HTML, /\.qgroup\{/);
  new Function(BOARD_JS);
});

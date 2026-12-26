// P153 (card 9fb04b4f, Sam via Helper2 log 17048, 3 Dec): "the navigation does not flow. The Hub is not linked to
// anything else, you cannot get in and out of the Hub from the Brain. The Queue, the Board, and the Hub are all
// different and disconnected. An idea submission and an issue submission should be the same single flow, one line,
// where he selects which one it is. If he picks the wrong one, the system should detect it or prompt him."
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("function " + name + "(")); return s.slice(0, s.indexOf("\n}\n") + 2); };

test("the nav has the Hub, and the Hub opens as the side window", () => {
  assert.match(BOARD_HTML, /<a href="\/queue" data-v="queue">My queue<b id="queue-n"><\/b><\/a><a href="\/hub" data-v="hub">Hub<\/a>/);
  assert.match(BOARD_JS, /function openHub\(/);
  assert.match(fn("openHub"), /window\.open\("\/hub", "brain-hub"/);
});

test("inside the Hub the nav shows, and its links open in the main Brain window", () => {
  assert.doesNotMatch(BOARD_HTML, /\.hub #nav,/, "the Hub hides the nav");
  assert.match(BOARD_JS, /function navTo\(/);
  assert.match(fn("navTo"), /view\(\) === "hub" && !noSideWindow\(\) && window\.opener && !window\.opener\.closed/);
  assert.match(fn("navTo"), /window\.opener\.location\.href = path; window\.opener\.focus\(\)/);
});

test("the Board links to My queue, and My queue links to the Board", () => {
  assert.match(fn("headline"), /link\("\/queue", "Answer them in My queue"/);
  // Since P165 the Board is always in the top bar, next to My queue, so the queue page no longer repeats the link.
  assert.match(BOARD_HTML, /<nav id="nav" aria-label="Views">[^]*<a href="\/" data-v="board">Board<\/a>[^]*?<\/nav>/);
});

test("one capture box files an idea, a problem or a note, picked in one line", () => {
  const cap = fn("captureBox");
  for (const k of ["idea", "problem", "business", "personal"]) assert.match(cap, new RegExp('\\["' + k + '", '));
  assert.match(cap, /api\("\/api\/ideas"/);
  assert.match(cap, /api\("\/api\/cards"/);
  assert.match(cap, /api\("\/api\/notes"/);
  assert.match(fn("quickCapture"), /captureBox\(/);
  assert.match(fn("reportIssue"), /captureBox\(/);
  assert.match(BOARD_HTML, /id="issue-btn"[^>]*>Idea or problem</);
});

test("a wrong pick is caught: the words are read and the person is asked", () => {
  const guess = new Function(fn("guessKind") + "\nreturn guessKind;")();
  assert.equal(guess("The Send to box doesn't work on my iPhone"), "problem");
  assert.equal(guess("Hub is broken, I can't get back to the board"), "problem");
  assert.equal(guess("What if the board showed a weekly summary?"), "idea");
  assert.equal(guess("It would be nice to have a dark theme for the hub"), "idea");
  assert.equal(guess("Call Robin about the Max proposal"), null);
  assert.match(fn("captureBox"), /guessKind\(words\)/);
  assert.match(fn("captureBox"), /await choose\(/);
});

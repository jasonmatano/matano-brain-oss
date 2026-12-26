// P158 (card 9fb04b4f, Helper2 logs 17312 and 17314, 3 Dec): the recheck of P157.
// 1. Who fixes it did not open in My queue, and opened once then never again in the Hub: the list of agents was
//    not loaded on those pages, and a click on a box that already had focus did not open the list.
// 2. The Who fixes it placeholder was cut off at the edge of the box.
// 3. The Idea or problem dialog said a problem files a card with the page you are on; only Problem with the Brain does.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("function " + name + "(")); return s.slice(0, s.indexOf("\n}\n") + 2); };

test("the picker loads its names when it opens empty, and a click opens it again", () => {
  const c = fn("combo");
  assert.match(c, /^function combo\(input, items, ensure\)/);
  assert.match(c, /if \(!rows\.length && ensure\) \{ await ensure\(\); if \(document\.activeElement === input\) draw\(\); \}/);
  assert.match(c, /input\.addEventListener\("click", \(\) => \{ if \(list\.hidden\) open\(\); \}\)/);
});

test("Who fixes it loads the agents it lists", () => {
  assert.match(fn("captureBox"), /combo\(to, \(\) => roster\.map\(\(a\) => \(\{ value: a\.name, label: agentLabel\(a\) \}\)\), loadRoster\)/);
});

test("the Who fixes it placeholder fits the box", () => {
  const cap = fn("captureBox");
  assert.match(cap, /kind === "issue" \? "A coordinator routes it" : "It waits in Ready"/);
  for (const m of cap.matchAll(/placeholder = [^;]*/g)) for (const s of m[0].match(/"[^"]*"/g)) assert.ok(s.length - 2 <= 24, s + " is too long for the box");
});

test("the dialog says only a problem with the Brain records the page", () => {
  const r = fn("reportIssue");
  assert.doesNotMatch(r, /A problem files a card with the page you are on/);
  assert.match(r, /A problem with the Brain also records the page you are on/);
});

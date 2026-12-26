// P149 (card 9fb04b4f, Helper2's desktop review of Agents and Projects, 3 Dec).
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";
import { quietFor } from "../src/backup.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("function " + name + "(")); return s.slice(0, s.indexOf("\n}\n") + 2); };

// P234 changed the unit from cards to open requests; the lane head and My queue still share one count.
test("the Needs you lane head shows the same count as My queue", () => {
  assert.match(fn("needRows"), /dataset\.count = /);
  assert.match(BOARD_JS, /count = rows \? Number\(rows\.dataset\.count\)/);
});

test("agent talk folds under a counted summary, and each line is cut at a word with an ellipsis", () => {
  const a = fn("drawAgents");
  assert.match(a, /el\("details", \{ class: "pane talkpane" \}/);
  assert.match(a, /talk\.length \+ " open"/);
  assert.doesNotMatch(a, /Nothing here waits on you/);
  assert.match(a, /clip\(t\.text, \d+\)/);
  const clip = new Function(fn("clip") + "\nreturn clip;")();
  assert.equal(clip("short line", 40), "short line");
  const out = clip("one two three four five six seven", 15);
  assert.ok(out.endsWith("…") && out.length <= 16 && !/thr…|fou…/.test(out), out);
});

test("the Agents page says how many are here and what the dots mean", () => {
  const a = fn("drawAgents");
  assert.match(a, /agents\.length \+ " active, "/);
  assert.match(a, /Green: here now/);
});

test("a completed project shows no priority badge", () => {
  const s = BOARD_JS.slice(BOARD_JS.indexOf("for (const p of list) {"));
  assert.match(s.slice(0, 1200), /p\.status !== "done" && p\.priority !== "normal"/);
});

test("a hand-over says how long an agent was quiet in hours or days, not thousands of minutes", () => {
  assert.equal(quietFor(45), "45 minutes");
  assert.equal(quietFor(1065), "17 hours");
  assert.equal(quietFor(6798), "4 days");
});

// P150 (Helper2's P149 recheck): the page says what dormant means, and an agent with work waiting on a person does
// not also say "Nothing in Working".
test("the Agents heading says what makes an agent dormant", () => {
  assert.match(fn("drawAgents"), /Dormant: wrote on no card for a day and owns nothing open/);
});

test("Nothing in Working shows only when nothing waits on a person either", () => {
  assert.match(fn("drawAgents"), /if \(!g\.working\.length && !g\.waiting_on_a_person\) work\.append/);
});

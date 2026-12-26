// P157 (card 9fb04b4f, Sam via Helper2 log 17249, 3 Dec): the capture box had only "Problem with the Brain" for a
// problem, so a problem that was not about the Brain was filed as one. A general Problem comes first and is the
// default pick; a coordinator routes it unless the person names who fixes it.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("function " + name + "(")); return s.slice(0, s.indexOf("\n}\n") + 2); };
const cap = fn("captureBox");

test("a general Problem is the first option, before Problem with the Brain", () => {
  const kinds = [...cap.matchAll(/\["(\w+)", "([^"]+)", "[^"]*"\]/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(kinds.map((k) => k[0]), ["auto", "issue", "todo", "idea", "feature", "problem", "ticket", "business", "personal", "sop", "runbook"]);
  assert.equal(kinds[1][1], "Problem", "after Auto (P177), a general Problem is the first kind to pick by hand");
  assert.equal(kinds[5][1], "Problem with the Brain");
});

test("Auto is the default pick since P177 (Sam, 5 Dec: a coordinator sets the kind); Problem was before", () => {
  assert.match(cap, /let kind = store\.get\("brain\.capKind3", "auto"\)/);
});

test("a general Problem files a card for a coordinator to route, or for the person named", () => {
  assert.match(cap, /if \(k === "issue"\) \{/);
  assert.match(cap, /title: "Problem: " \+ first, lane: who \? "queued" : "inbox"/);
  assert.doesNotMatch(cap.slice(cap.indexOf('if (k === "issue")'), cap.indexOf('if (k === "problem")')), /area: "Board"/, "a general problem is not filed as a Board problem");
});

test("Who fixes it shows for both kinds of problem", () => {
  assert.match(cap, /toRow\.hidden = !isProblem\(kind\)/);
});

test("problem-sounding words under Idea are offered as a general Problem, not a Brain problem", () => {
  assert.match(cap, /const target = guess === "problem" \? "issue" : "idea"/);
  assert.match(cap, /File it as a problem instead of an idea\?/);
  assert.doesNotMatch(cap, /File it as a problem with the Brain instead of an idea\?/);
});

test("the Idea or problem dialog reloads the board after a general Problem too", () => {
  assert.match(fn("reportIssue"), /if \(k === "auto" \|\| k === "issue" \|\| k === "problem" \|\| k === "ticket" \|\| k === "idea" \|\| k === "todo" \|\| k === "feature"\)/);
});

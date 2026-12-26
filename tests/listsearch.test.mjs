// P109 (card 9e4fff7f, backend 6 of 9fb04b4f): My queue, Projects and Agents each have a search box that filters as
// you type and keeps its words when the list redraws.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

test("queue, projects and agents each end by adding the search box over their items", () => {
  new Function(BOARD_JS);
  const end = (name, next) => BOARD_JS.slice(BOARD_JS.indexOf("async function " + name + "("), BOARD_JS.indexOf(next, BOARD_JS.indexOf("async function " + name + "(")));
  assert.match(end("drawQueue", "const KIND = "), /listSearch\(".qitem", "questions"\);\s*\}\s*$/);
  assert.match(BOARD_JS, /listSearch\(".grid > \.card\.agent", "agents"\)/);
  assert.match(BOARD_JS, /listSearch\(".grid > \*", "projects"\)/);
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function listSearch("), BOARD_JS.indexOf("// The always-open queue"));
  assert.match(fn, /words\.every\(/, "every word must match");
  assert.match(fn, /listQ\[key\]/, "the words stay across a redraw");
  assert.match(fn, /" of " \+ all/, "it says how many match");
});

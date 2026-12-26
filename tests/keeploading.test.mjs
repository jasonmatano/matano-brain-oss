// P136 (card 9fb04b4f, Helper2's live check): Projects sat blank for up to 30 seconds. The page cleared its
// "Loading projects" line before asking the Worker, so nothing said it was coming. A page keeps its loading line
// until its answer is in.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

test("no page clears its loading line before its answer is in", () => {
  for (const f of ["drawClients", "drawAgents", "drawKnowledge", "drawProjects", "drawProject"]) {
    const body = BOARD_JS.slice(BOARD_JS.indexOf("async function " + f + "("));
    const head = body.slice(0, body.indexOf("\n", body.indexOf("\n") + 1));
    assert.doesNotMatch(head, /clear\(page\)/, f + " clears before it fetches");
    assert.match(body.slice(0, 400), /await [^\n]*\n\s*clear\(page\);/, f + " clears once its answer is in");
  }
});

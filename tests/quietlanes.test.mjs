// P116: Needs you and Working lead the board; every other lane starts folded and opens from its count (Dec 3 review).
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

test("only Needs you and Working are open by default, under a new remembered key", () => {
  new Function(BOARD_JS);
  const m = /let folded = store\.get\(FOLD_KEY, (\{[^}]*\})\)/.exec(BOARD_JS);
  const def = new Function("return " + m[1])();
  assert.deepEqual(Object.keys(def).sort(), ["backlog", "done", "inbox", "parked", "pending", "queued", "staging"]);
  assert.ok(!("needs" in def) && !("progress" in def));
  assert.match(BOARD_JS, /const FOLD_KEY = "brain\.fold\.v2"/);
  assert.doesNotMatch(BOARD_JS, /store\.set\("brain\.fold"/);
});

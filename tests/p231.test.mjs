// P231 (card 7fd9284b, Helper log 26275): on My queue the list lagged one tap behind the status pills. The pill lit
// at once, but the list was drawn only after the asks and cards were read again from the server, so for that whole
// round trip the list under the new pill was the old one. A tap now draws the list at once from what is already
// loaded; only the first draw and a refresh read the server.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.search(new RegExp("(async )?function " + name + "\\("))); return s.slice(0, s.indexOf("\n}\n") + 2); };

test("tapping a status pill draws the list at once, without reading the server again", () => {
  const s = fn("statusPills");
  assert.match(s, /queueFilter = queueFilter === lane \? "needs" : lane; for \(const b of row\.children\) [^;]*; paintQueue\(\);/);
  assert.doesNotMatch(s, /drawQueue\(\)/, "a tap must not wait for the server before the list changes");
});

test("the list is drawn by a plain function that never waits", () => {
  const p = fn("paintQueue");
  assert.match(p, /^function paintQueue\(\)/, "paintQueue is not async");
  assert.doesNotMatch(p, /await|api\(/);
  assert.match(p, /if \(queueFilter !== "needs"\) \{/);
  assert.match(p, /const shown = cards\.filter\(\(c\) => c\.lane === queueFilter\);/);
});

test("reading the server keeps the asks and then draws through the same function", () => {
  const q = fn("drawQueue");
  assert.match(q, /if \(mine !== queueDraw\) return;\n  queueAsks = asks;\n  paintQueue\(\);/);
  assert.doesNotMatch(q, /statusPills\(/, "only paintQueue builds the pills");
});

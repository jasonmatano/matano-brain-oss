// P161, Helper2's slice 1 follow ups on card 87536362 (4 Dec 2026): a Problem dragged to Done on the board skipped
// "What fixed it?", and a Library search could show an older answer when an earlier, slower request finished last.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("async function " + name + "(")); return s.slice(0, s.indexOf("\n}\n") + 2); };

test("dragging a Problem or Ticket to Done on the board asks What fixed it?, as the card page does", () => {
  assert.match(fn("move"), /lane === "done" && fixable\(r\.card\)\) await askWhatFixed\(r\.card\)/);
});

test("only the newest Library search draws the page, so a slower older answer cannot replace it", () => {
  const lib = fn("drawLibrary");
  assert.match(lib, /const mine = drawLibrary\.seq = \(drawLibrary\.seq \|\| 0\) \+ 1;/);
  assert.match(lib, /if \(mine !== drawLibrary\.seq\) return;/);
  assert.ok(lib.indexOf("if (mine !== drawLibrary.seq) return;") < lib.indexOf("clear(page)"), "checked before the page is cleared");
});

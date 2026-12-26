// P120 (card 9fb04b4f, audit item 12): every header control says what it does, the search box says what it searches,
// a page shows it is loading while it loads, and an empty lane says what empty means there.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS, BOARD_HTML } from "../src/board.js";

test("each header control has a plain label or a title saying what it does", () => {
  assert.match(BOARD_HTML, /id="q" type="search" placeholder="Search cards {2}\/" title="Search card titles, summaries and notes\. Press \/ to jump here" aria-label="Search card titles, summaries and notes"/);
  assert.match(BOARD_HTML, /id="theme-btn" title="Switch the whole board between light and dark"/);
  assert.match(BOARD_HTML, /id="members-btn" title="Who can sign in, and what each person may do" hidden/);
  assert.match(BOARD_HTML, /id="help-btn" title="Keyboard shortcuts" aria-label="Keyboard shortcuts">Shortcuts</);
  assert.match(BOARD_HTML, /id="signout" title="Sign out of the Brain on this browser"/);
  // Since P169 the Board uses the shared capture box, whose Send says on hover what it does (tests/p166.test.mjs).
  assert.doesNotMatch(BOARD_HTML, />Add card</);
});

test("a page says it is loading until it is drawn, and the board does too", () => {
  assert.match(BOARD_HTML, /<main id="lanes"><p class="empty loading" role="status">Loading the board…<\/p><\/main>/);
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("async function route("), BOARD_JS.indexOf("// ---- files"));
  assert.match(fn, /class: "empty loading", role: "status", text: "Loading " \+/);
});

test("an empty lane says what empty means there", () => {
  const from = BOARD_JS.indexOf("const LANE_EMPTY ="), to = BOARD_JS.indexOf(";", from);
  assert.ok(from > 0, "LANE_EMPTY is missing");
  const E = new Function("return " + BOARD_JS.slice(from + "const LANE_EMPTY =".length, to))();
  for (const lane of ["needs", "progress", "staging", "inbox", "queued", "pending", "parked", "backlog", "done"]) assert.ok(E[lane], lane);
  assert.equal(E.needs, "Nothing needs you right now.");
  assert.match(BOARD_JS, /el\("div", \{ class: "empty", text: LANE_EMPTY\[lane\] \|\| "Nothing here\." \}\)/);
});

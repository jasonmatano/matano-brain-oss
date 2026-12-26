// P189 (card 43c9d820, Sam 7 Dec, with a screenshot of Needs you): "for needs you, on the board page, we need to be
// able to expand this. i dont want to have to open a new page to see this. also the top header should have more items
// visible on desktop." Each ask in Needs you unfolds in place, showing the whole ask with its answer buttons (the
// same view My queue gives), and a card with no ask unfolds to its whole next step. On a desktop the header shows
// more views beside My queue, Hub and Board; a phone keeps them under More.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS, BOARD_HTML } from "../src/board.js";

const rows = () => BOARD_JS.slice(BOARD_JS.indexOf("const openNeeds = new Set()"), BOARD_JS.indexOf("async function answerRow("));

test("an ask in Needs you unfolds in place instead of sending the person to another page", () => {
  const fn = rows();
  assert.ok(fn.length > 100, "needRows not found");
  assert.doesNotMatch(fn, /link\("\/asks\//, "an ask still links away to its own page");
  assert.match(fn, /"aria-expanded"/, "the row has no toggle");
  assert.match(fn, /askNode\(/, "the unfolded row does not show the whole ask with its answer buttons");
  assert.match(fn, /openNeeds/, "an unfolded row does not stay open when the board redraws");
});

test("an approval keeps its Approve and Deny on the line, and a card with no ask unfolds to its whole next step", () => {
  const fn = rows();
  assert.match(fn, /x\.kind === "approval"/);
  assert.match(fn, /Approve and merge/);
  assert.match(fn, /class: "needmore"/, "a card without an ask does not unfold");
});

test("the desktop header shows more views, and a phone keeps them under More", () => {
  const nav = BOARD_HTML.slice(BOARD_HTML.indexOf('<nav id="nav"'), BOARD_HTML.indexOf("</nav>", BOARD_HTML.indexOf('<nav id="nav"')));
  for (const v of ["pending", "projects", "agents", "week"]) assert.match(nav, new RegExp('class="wide[^"]*" href="/[^"]*" data-v="' + v + '"'), v + " is not in the desktop header");
  assert.match(BOARD_HTML, /#nav a\.wide\{display:none\}/, "the extra views are not hidden on small screens");
  assert.match(BOARD_HTML, /@media \(min-width:1180px\)\{#nav a\.wide1\{display:inline-flex\}#morenav a\.wide1\{display:none\}\}/);
  // Both copies of Snoozed carry the count.
  assert.match(BOARD_JS, /function setPend\(/);
  assert.doesNotMatch(BOARD_JS, /\$\("#pend-n"\)\.textContent =/);
});

// P106: the navy and blue gradient look, light and dark, with one switch for the whole board (Sam via Helper2, 3 Dec).
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

test("both themes use the CRM palette (navy #0B2545, blues #2E7CF6 and #5B9BFF) with a gradient header and page wash, and no other accent", () => {
  assert.match(BOARD_HTML, /--navy:#0B2545/);
  assert.match(BOARD_HTML, /--blue:#2E7CF6/);
  assert.match(BOARD_HTML, /--blue:#5B9BFF/, "dark mode blue");
  assert.equal((BOARD_HTML.match(/--deck-grad:linear-gradient/g) || []).length, 3, "light, dark by system setting, dark by switch");
  assert.equal((BOARD_HTML.match(/--page-grad:linear-gradient/g) || []).length, 3);
  assert.match(BOARD_HTML, /\.deck\{[^}]*var\(--deck-grad\)/);
  assert.match(BOARD_HTML, /body\{[^}]*var\(--page-grad\)/);
  assert.doesNotMatch(BOARD_HTML, /#19B8A6/i, "the old teal accent is gone");
  assert.doesNotMatch(BOARD_HTML, /#2E6BF0/i, "the old blue is gone");
});

test("the switch says what it does and covers the whole page", () => {
  new Function(BOARD_JS);
  assert.match(BOARD_JS, /dark \? "Light mode" : "Dark mode"/);
  assert.match(BOARD_JS, /root\.setAttribute\("data-theme", next\)/, "it sets the theme on the root, so every view follows");
});

test("a plain approval does not print the word null under its text (seen on the phone queue, 3 Dec)", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function askNode("), BOARD_JS.indexOf("function sendBack("));
  assert.doesNotMatch(fn, /\)\), merges, el\(/);
  assert.match(fn, /\.\.\.\(merges \? \[merges\] : \[\]\)/);
});

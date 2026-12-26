// P138 (card 9fb04b4f, Helper2's top layout change 2): one bold summary line on every card. The board's cards have had
// it since P115; the card's own page never showed the summary at all. It now sits in bold under the title, and a
// person who can edit the card writes it there.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

test("the card page shows the summary in bold under the title, editable in place", () => {
  assert.match(BOARD_JS, /const sum = el\("textarea", \{ name: "summary", class: "pagesum", "aria-label": "Summary", rows: 1, placeholder: nextLine\(c\) \|\| "One line: where this stands" \}\);/);
  assert.match(BOARD_JS, /sum\.addEventListener\("change", \(\) => save\("summary", sum\)\);/);
  assert.match(BOARD_JS, /el\("h1", \{ class: "title" \}, title\), st && \(canEdit \|\| c\.summary\) \? el\("h2", \{ class: "standhead", text: "Where it stands" \}\) : null, canEdit \|\| c\.summary \? sum : null,/);
  assert.match(BOARD_HTML, /\.pagesum\{[^}]*font-weight:700/);
});

test("a card nobody holds says The coordinators have the next step, capitalized as a sentence", () => {
  assert.match(BOARD_JS, /who \+ \(c\.owner \? " has" : " have"\) \+ " the next step"/);
});

test("the sentence starts with a capital", () => { assert.match(BOARD_JS, /const who = c\.owner \|\| "The coordinators";/); });

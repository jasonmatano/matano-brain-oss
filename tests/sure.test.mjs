// P135 (card 9fb04b4f, Helper2's live check): confirm() can be dismissed without a word (an automated browser, a
// blocked dialog), which left Mark the project done and Hand to a backup looking dead. Every yes or no is asked on
// the page itself.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

test("no native confirm is left; each yes or no is asked on the page", () => {
  assert.doesNotMatch(BOARD_JS, /[^.\w]confirm\(/);
  assert.match(BOARD_JS, /function sure\(text, yes = "Yes", no = "Cancel"\)/);
  assert.match(BOARD_JS, /role: "alertdialog", "aria-modal": "true"/);
  assert.ok((BOARD_JS.match(/await sure\(/g) || []).length >= 7);
  assert.match(BOARD_HTML, /\.sure\{position:fixed;inset:0/);
});

test("Mark the project done asks on the page when cards are still open", () => {
  assert.match(BOARD_JS, /text: "Mark the project done", onclick: async \(\) => \{ const open = p\.progress\.total - p\.progress\.done; if \(open && !\(await sure\(/);
});

// P129 (card 9fb04b4f, review item 1, mobile first): on a phone every control is at least 44px tall, as Sam asked.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML } from "../src/board.js";

test("on a small screen, buttons, fields, pickers, nav links and chips are at least 44px tall", () => {
  const m = BOARD_HTML.match(/@media \(max-width:760px\)\{\/\* tap targets \*\/([^}]*)\{min-height:44px[^}]*\}\}/);
  assert.ok(m, "the phone tap target rule is missing");
  for (const sel of ["button", "select", "input", "summary", "#nav a", ".tools a"]) assert.ok(m[1].split(",").includes(sel), sel);
});

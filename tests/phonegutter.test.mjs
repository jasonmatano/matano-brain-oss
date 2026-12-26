// P148 (card 9fb04b4f): at phone width #page has no padding so card-page panes run edge to edge, but that left the
// headings, search bars and lists on This week, Ideas, Notes and the other pages touching the screen's left edge.
// Everything in #page that is not a boxed pane keeps a side gutter.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML } from "../src/board.js";

test("at phone width, page text that is not in a pane keeps a side gutter", () => {
  const m = BOARD_HTML.match(/@media \(max-width:760px\)\{[^@]*/)[0];
  assert.match(m, /#page\{padding:0\}/, "panes still run edge to edge");
  const rule = m.match(/#page>([^{]*)\{padding-left:(\d+)px;padding-right:(\d+)px\}/);
  assert.ok(rule, "a gutter rule exists for #page's children");
  for (const boxed of [".pane", ".cols", ".bar", ".qitem"]) assert.ok(rule[1].includes(":not(" + boxed + ")"), boxed + " keeps its own box");
  assert.ok(Number(rule[2]) >= 12 && rule[2] === rule[3], "an even gutter of at least 12px");
});

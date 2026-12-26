// The product is called Matano Brain, in full, wherever its name stands alone (the owner, 26 Dec). Inside a sentence
// "the Brain" stays, and "Brain" is also the name of the actor that writes the board's own log lines.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BOARD_HTML } from "../src/board.js";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("the product is named in full where its name stands alone", () => {
  assert.match(read("README.md"), /^# Matano Brain$/m);
  assert.match(read("docs/install.md"), /^# Install Matano Brain$/m);
  assert.match(BOARD_HTML, /<h2>Ask Matano Brain<\/h2>/);
  assert.match(read("src/board.js"), /card\.title \|\| "Matano Brain"/);
  assert.match(read("src/board.js"), /center: "Matano Brain"/);
  for (const text of [read("README.md"), read("docs/install.md"), BOARD_HTML]) assert.doesNotMatch(text, /(?:aria-label|title)="Ask the Brain|<h2>Ask the Brain|^#+ (?:Install )?Brain$/m);
});

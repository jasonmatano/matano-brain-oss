// P226: the board's Working count leaves out only the cards the idle sweep marks idle. The sweep never judges a card
// held by a person or an app, or one waiting on another card, so its hover text must not claim the owner wrote lately.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const board = readFileSync(new URL("../src/board.js", import.meta.url), "utf8");

test("the Working count's hover text does not claim every owner wrote within 2 hours", () => {
  assert.ok(!board.includes("Owner wrote within 2 hours"));
});

test("the Working count's hover text says which cards are never marked idle", () => {
  assert.match(board, /\["Working", n\(\(c\) => c\.lane === "progress" && !c\.idle_hours\), "In Working and not marked idle\. A card held by a person or an app, or waiting on another card, is never marked idle"\]/);
});

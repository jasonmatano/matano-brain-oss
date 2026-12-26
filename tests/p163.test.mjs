// P163, card 7fd9284b (Sam on his iPhone, 4 Dec 2026, 1:45 AM: "In hub. Clicking to board or queue doesn't work").
// On a phone the Hub opened as a new tab and its links moved the hidden tab behind it, so a tap seemed to do nothing.
// On a touch device with no mouse there is no side window: the Hub opens in place and its links move the Hub itself.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("function " + name + "(")); return s.slice(0, s.indexOf("\n}") + 2); };

test("a phone or tablet has no side window", () => {
  assert.match(BOARD_JS, /const noSideWindow = \(\) => window\.matchMedia\("\(hover: none\)"\)\.matches;/);
});

test("on a phone the Hub opens in the same tab, not a new one hidden from view", () => {
  assert.match(fn("openHub"), /if \(noSideWindow\(\)\) return go\("\/hub"\);/);
});

test("on a phone a link in the Hub moves the Hub itself, never a tab behind it", () => {
  assert.match(fn("navTo"), /view\(\) === "hub" && !noSideWindow\(\) && window\.opener && !window\.opener\.closed/);
});

test("the Hub only says links open in the main window when that is true", () => {
  assert.match(BOARD_JS, /else if \(!noSideWindow\(\) && window\.opener && !window\.opener\.closed\) bar\.append\(el\("small", \{ text: "Links here open in your main Brain window\." \}\)\);/);
});

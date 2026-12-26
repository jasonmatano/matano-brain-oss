// P147 (card 9fb04b4f, Helper2's live check of 3 Dec): on Notes and Ideas the nav showed "Snoozed" with no count while
// the Board showed "Snoozed 2", because only the board loads the cards the count comes from. And a full reload of
// those pages showed a blank pale screen until the sign-in check answered. The count now shows on every page, and a
// loading line shows from the first paint.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

test("the queue check fills the Snoozed count on pages without the cards", () => {
  const body = BOARD_JS.slice(BOARD_JS.indexOf("async function watchQueue("));
  const fn = body.slice(0, body.indexOf("\n}\n"));
  assert.match(fn, /lane=pending/, "watchQueue asks for the snoozed cards");
  assert.match(fn, /setPend\(/, "watchQueue sets the Snoozed count");
});

test("a loading line shows before the sign-in check answers, and goes once it does", () => {
  const boot = BOARD_HTML.indexOf('id="boot"'), app = BOARD_HTML.indexOf('<div id="app" hidden>');
  assert.ok(boot > 0 && boot < app, "the loading line sits before the app");
  assert.match(BOARD_HTML.slice(boot - 40, app), /role="status"/);
  const start = BOARD_JS.slice(BOARD_JS.lastIndexOf("(async () => {"));
  assert.match(start, /#boot"\)\.remove\(\)/, "startup removes the loading line");
});

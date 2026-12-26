// P111, from the 3 Dec audit on card 9fb04b4f: tab titles per page (item 11), one time format labeled with its zone (item 5),
// and no duplicate area and role pill (item 8).
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

test("every page is titled for what it shows", () => {
  new Function(BOARD_JS);
  assert.match(BOARD_JS, /TITLES\[v\] \|\| "Board"\) \+ " \| "/);
  assert.match(BOARD_JS, /queue: "My queue"/);
});

test("times show in Eastern time, labeled, never bare UTC", () => {
  assert.doesNotMatch(BOARD_JS, /" UTC"/);
  const from = BOARD_JS.indexOf('let ZONE = "UTC"'), to = BOARD_JS.indexOf("const quiet = ");
  assert.ok(from > 0 && to > from, "the time format code moved");
  const page = new Function("const when = (t) => Date.parse(t);" + BOARD_JS.slice(from, to) + "return { setZone, stamped };")();
  // 3 Dec 2026 07:15 UTC is 2:15 AM in New York.
  page.setZone("America/New_York");
  assert.equal(page.stamped("2026-12-03T07:15:00Z"), "Dec 3, 2:15 AM ET");
  assert.equal(page.stamped("2026-07-03T06:15:00Z"), "Jul 3, 2:15 AM ET");
  // Another workspace's zone, and one with no short name of its own.
  page.setZone("America/Los_Angeles");
  assert.equal(page.stamped("2026-12-03T07:15:00Z"), "Dec 2, 11:15 PM PT");
  page.setZone("Europe/Paris");
  assert.equal(page.stamped("2026-12-03T07:15:00Z"), "Dec 3, 8:15 AM GMT+1");
  assert.equal(page.stamped("not a time"), "");
});

test("a card whose role repeats its area shows it once", () => {
  assert.match(BOARD_JS, /String\(c\.role\)\.toLowerCase\(\) !== String\(c\.area \|\| ""\)\.toLowerCase\(\)/);
});

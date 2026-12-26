// P168 (card 7fd9284b, Sam approved the layout 4 Dec; Helper2 log 17644 points 1, 6, 7 and 8): the Board loses its pill
// rows. One lane picker and one area picker replace the lane tiles and the area chips, a phone shows one lane at a
// time, the Today feed moves below the lanes, and the headline is plain, one size, not underlined.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.search(new RegExp("(async )?function " + name + "\\("))); return s.slice(0, s.indexOf("\n}\n") + 2); };

test("one lane picker and one area picker replace the tile and chip rows", () => {
  assert.match(BOARD_HTML, /<div id="tiles" class="pickers" role="group" aria-label="Show"><select id="lanepick" aria-label="Lane"><\/select><select id="areapick" aria-label="Area"><\/select><\/div>/);
  const t = fn("tiles");
  assert.match(t, /el\("option", \{ value: "", text: "All lanes" \}\)/);
  assert.match(t, /text: label \+ " \(" \+ n \+ "\)"/);
  const a = fn("areas");
  assert.match(a, /el\("option", \{ value: "", text: "All areas" \}\)/);
  assert.match(a, /areaKey\(c\.area\)/);
  assert.doesNotMatch(BOARD_JS, /class: "areachip"/);
  assert.doesNotMatch(BOARD_JS, /class: "tile"/);
});

test("picking a lane shows only that lane, unfolded; All lanes shows every lane", () => {
  const r = fn("render");
  assert.match(r, /if \(laneView && lane !== laneView\) continue;/);
  assert.match(r, /const shut = !laneView && !!folded\[lane\] && !q;/);
  assert.match(BOARD_JS, /\$\("#lanepick"\)\.addEventListener\("change", \(\) => \{ laneView = \$\("#lanepick"\)\.value; store\.set\("brain\.laneView", laneView\); render\(\); \}\)/);
});

test("a phone shows one lane at a time, Needs you first, until another is picked", () => {
  assert.match(BOARD_JS, /let laneView = store\.get\("brain\.laneView", null\);\nif \(laneView === null\) laneView = window\.matchMedia\("\(max-width:760px\)"\)\.matches \? "needs" : "";/);
});

test("the Today feed sits below the lanes, off the top of the Board", () => {
  assert.match(BOARD_HTML, /<main id="lanes">[^]*?<\/main><div id="today" hidden><\/div><main id="page" hidden>/);
  assert.doesNotMatch(BOARD_HTML, /<div id="watchbar" hidden><\/div><div id="today" hidden><\/div>/);
  assert.match(fn("route"), /if \(!board\) \$\("#today"\)\.hidden = true;/);
});

test("the headline is one plain size, with no underline", () => {
  assert.match(BOARD_HTML, /#headline\{font-size:20px;line-height:1\.3;font-weight:650;margin:6px 0 4px;max-width:none\}#headline a\{text-decoration:none/);
});

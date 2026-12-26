// P173 (card 7fd9284b, Helper 17715 point 2, still open in 17796 and 17802): "Size the text and buttons to one
// scale on both phone and desktop." Measured on /queue at 1280px, the step and send-back buttons were 25px high with
// 12px text, under 14px step text; on a phone they were 34px and 13px. Desktop now uses the phone's button scale.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML } from "../src/board.js";

const css = BOARD_HTML.slice(0, BOARD_HTML.indexOf("</style>"));
const outsideMedia = (s) => { let depth = 0, out = ""; for (let i = 0; i < s.length; i++) { if (s.startsWith("@media", i)) { const open = s.indexOf("{", i); depth = 1; i = open; while (depth && ++i < s.length) { if (s[i] === "{") depth++; else if (s[i] === "}") depth--; } continue; } out += s[i]; } return out; };

test("the step, small and send-back buttons use one scale at every width, not only on a phone", () => {
  assert.match(outsideMedia(css), /\/\* P173 one button scale \*\/\.qbody button\.small,\.stepacts button,\.sendbox \.attach,\.sendbox \.qact button\{min-height:34px;font-size:13px;padding:4px 10px\}/);
});

test("the why line reads at the step text size on desktop too", () => {
  assert.match(outsideMedia(css), /\/\* P173 one button scale \*\/[^\n]*\.qbody \.qwhy\{font-size:14px\}/);
});

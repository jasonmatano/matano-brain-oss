// P160, the phone view (card 7fd9284b, Sam 3 Dec 2026: "no horizontal overflow, all text wraps, pills wrap, buttons
// fit or stack, nothing clipped at the right edge"). Chromium at 390px showed no overflow, so the screenshots came from
// Safari on an iPhone. These rules are the ones Safari needs and Chromium forgives; each test reads the last phone block.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML } from "../src/board.js";

const css = BOARD_HTML.slice(0, BOARD_HTML.indexOf("</style>"));
const phone = (() => { const i = css.lastIndexOf("/* P160 phone */"); assert.ok(i > 0, "the P160 phone block is there"); return css.slice(i); })();

test("Safari keeps its own text size, so a turned phone does not blow the type up past the edge", () => {
  assert.match(css, /html\{-webkit-text-size-adjust:100%;text-size-adjust:100%\}/);
});

test("on a phone every flex and grid child may shrink, and long words and links break", () => {
  assert.match(phone, /#page \*,header \*\{min-width:0\}/);
  assert.match(phone, /overflow-wrap:anywhere;word-break:break-word/);
  assert.match(phone, /a\{overflow-wrap:anywhere;word-break:break-all\}/, "a URL with no spaces still breaks");
});

test("the step buttons, Send to and the Needs you buttons wrap onto a second row instead of running off", () => {
  assert.match(phone, /\.stepacts,\.sendto,\.needact,\.kinds,\.bar,\.tools\.open\{flex-wrap:wrap\}/);
  assert.match(phone, /\.needact\{flex-shrink:1\}\.needact button,\.needact a\.needopen\{min-width:0\}/);
  assert.match(phone, /button\{white-space:normal;max-width:100%;height:auto\}/);
});

test("form fields fit the screen: Send to and Who fixes it no longer insist on 240px", () => {
  assert.match(phone, /\.sendto select,\.sendto input\{min-width:0;width:100%;flex:1 1 100%\}/);
  assert.match(phone, /#page input,#page select,#page textarea\{max-width:100%;box-sizing:border-box\}/);
  assert.match(phone, /textarea::placeholder\{white-space:pre-wrap\}/);
});

test("the menu wraps to a second row on a phone, so Board is never half off the edge", () => {
  assert.match(phone, /#nav\{flex-wrap:wrap;overflow-x:visible\}/);
});

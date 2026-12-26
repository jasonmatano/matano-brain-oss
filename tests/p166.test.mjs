// P166 (card 7fd9284b, Sam approved the layout 4 Dec; Helper2 log 17644 points 2, 3 and 7; Sam's mockup comments
// "i dont like that its two lines" and "are these clickable?"): My queue opens on the capture box, its chips sit on
// one line with Send at the right, then one line of status pills that filter the list in place.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.search(new RegExp("(async )?function " + name + "\\("))); return s.slice(0, s.indexOf("\n}\n") + 2); };

test("My queue opens on the capture box, then the status pills; the Hub bar moves to the end", () => {
  const q = fn("paintQueue");
  assert.match(q, /page\.append\(quickCapture\(\), statusPills\(counts\)\)/);
  assert.ok(q.indexOf("page.append(hubBar())") > q.indexOf("statusPills(counts)"), "the Hub bar comes after the list");
  assert.doesNotMatch(q, /page\.append\(hubBar\(\), quickCapture\(\)\)/);
});

test("the capture box asks one short question and keeps chips and Send on one line", () => {
  const cap = fn("captureBox");
  assert.match(cap, /placeholder: "What do you need\?"/);
  assert.match(cap, /el\("div", \{ class: "caprow" \+ \(kind === "auto" \? " quiet" : ""\) \}, kindSel, chips, kind === "auto" \? more : null, pick\.btn, pick\.input, pick\.rec, send\)/);
  assert.match(cap, /send\.textContent = "Send"/);
  // What Send does is still said, to a screen reader and on hover.
  assert.match(cap, /send\.title = kind === "auto" \? "Send it for a coordinator to sort" : kind === "ticket" \? "File the ticket" : isProblem\(kind\) \? "File the problem"/);
  assert.match(BOARD_HTML, /\.caprow\{display:flex;gap:8px;align-items:center[^}]*\}[^\n]*\.caprow \.kinds\{flex:1 1 auto;min-width:0;flex-wrap:nowrap!important;overflow-x:auto/);
  assert.match(BOARD_HTML, /\.caprow \.kind\{flex:none\}/);
});

test("one line of status pills, each a button that filters the list below in place", () => {
  const s = fn("statusPills");
  for (const [lane, word] of [["needs", "need you"], ["progress", "working"], ["staging", "ready"], ["pending", "snoozed"]]) assert.match(s, new RegExp('\\["' + lane + '", "' + word + '"'));
  assert.match(s, /role: "tab", "aria-selected": String\(queueFilter === lane\)/);
  // Tapping the pill already open goes back to the default, the cards that need you.
  assert.match(s, /queueFilter = queueFilter === lane \? "needs" : lane; for \(const b of row\.children\) [^;]*; paintQueue\(\);/);
  assert.match(BOARD_HTML, /\.spills\{display:flex;gap:6px;margin:10px 0 6px;overflow-x:auto;scrollbar-width:none\}/);
});

test("a picked lane lists its cards as standard cards: title, one line summary, one action", () => {
  const q = fn("paintQueue");
  assert.match(q, /if \(queueFilter !== "needs"\) \{/);
  assert.match(q, /const shown = cards\.filter\(\(c\) => c\.lane === queueFilter\);[^]*for \(const c of shown\) page\.append\(stdCard\(c\)\)/);
  const sc = fn("stdCard");
  assert.match(sc, /class: "scard"/);
  assert.match(sc, /c\.summary \|\| c\.action \|\| ""/);
  assert.match(sc, /text: "Open"/);
  // P233: the summary wraps to two lines before it is cut (it was one line, which hid long summaries).
  assert.match(BOARD_HTML, /\.scard \.ssum\{[^}]*-webkit-line-clamp:2;line-clamp:2;overflow:hidden/);
});

test("on a phone the chips keep their room and card titles break between words, not inside them", () => {
  assert.match(fn("captureBox"), /pick\.btn\.textContent = "\+"; pick\.btn\.title = "Add a screenshot, photo, video or voice note"; pick\.btn\.setAttribute\("aria-label", "Add screenshot"\)/);
  const css = BOARD_HTML.slice(0, BOARD_HTML.indexOf("</style>"));
  const i = css.indexOf("/* P166 titles break between words */");
  assert.ok(i > css.indexOf("/* P160 phone */"), "it comes after the P160 rule that breaks links anywhere");
  assert.match(css.slice(i), /^\/\* P166 titles break between words \*\/#page \.scard \.stitle,#page a\.qcard\{word-break:normal;overflow-wrap:anywhere\}/);
});

test("only Send is blue: the last chip is not styled as the button", () => {
  assert.match(BOARD_HTML, /\.caprow>button:last-child\{background:var\(--blue\)/);
  assert.doesNotMatch(BOARD_HTML, /\.caprow button:last-child/);
});

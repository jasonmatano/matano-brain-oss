// P167 (card 7fd9284b, Sam approved the layout 4 Dec; Helper2 log 17644 point 5): the card page reads in order.
// Title and where it stands first, then what is needed from you, then one facts line that opens to edit the details,
// and the work log folded behind a control. One column, on a phone and on the web.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.search(new RegExp("(async )?function " + name + "\\("))); return s.slice(0, s.indexOf("\n}\n") + 2); };
const page = fn("drawPage");

test("the details form is folded behind one facts line, after the ask and the reply box", () => {
  assert.match(page, /el\("details", \{ class: "facts" \}, el\("summary", \{\}, el\("span", \{ class: "factline", text: factLine\(c\) \}\), el\("span", \{ class: "editf", text: canEdit \? "Edit details" : "Details" \}\)\), el\("div", \{ class: "row meta" \}/);
  const top = page.slice(page.indexOf('page.append(el("section", { class: "pane top" }'));
  assert.ok(top.indexOf('class: "facts"') > top.indexOf("replyBox() : messageBox()"), "the facts come after the ask and the reply box");
  assert.ok(top.indexOf('class: "facts"') > top.indexOf('el("h2", { text: "Needed from you" })'));
});

test("the facts line says lane, owner, priority and due in one line", () => {
  const f = new Function("LANE_NAME", "day", fn("factLine") + "\nreturn factLine;")({ progress: "Working", needs: "Needs you" }, (d) => "Dec " + d.slice(8));
  assert.equal(f({ lane: "progress", owner: "Brain-Build", priority: "normal" }), "Working · Brain-Build");
  assert.equal(f({ lane: "needs", priority: "urgent", due: "2026-12-07" }), "Needs you · Nobody yet · Urgent · due Dec 07");
});

test("the work log is folded, with its count, and the page is one column", () => {
  assert.match(page, /el\("details", \{ class: "logfold" \}, el\("summary", \{\}, el\("h2", \{ text: "Work log" \}\), el\("span", \{ class: "lcount", text: String\(\(c\.log \|\| \[\]\)\.length\) \}\)\)/);
  assert.match(page, /page\.append\(el\("div", \{ class: "cols one" \}, left, right\)\)/);
  assert.match(BOARD_HTML, /\.cols\.one\{grid-template-columns:minmax\(0,1fr\);max-width:820px\}/);
});

test("on a phone the opened details stack in one column", () => {
  assert.match(BOARD_HTML, /@media \(max-width:760px\)\{\/\* P167 facts stack on a phone \*\/\.facts \.meta\{grid-template-columns:minmax\(0,1fr\)\}\}/);
});

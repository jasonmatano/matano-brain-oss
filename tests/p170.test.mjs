// P170 (card 7fd9284b, Helper logs 17710, 17715, 17716, 17718): fixes from Sam's phone video and the desktop check.
// The capture chips never cut a word on a phone, the words lead and the buttons follow, the send-back picker reads as a
// dropdown, send-back takes photos, videos and voice, /board is the Board, and the card page reads like the Board.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.search(new RegExp("(async )?function " + name + "\\("))); return s.slice(0, s.indexOf("\n}\n") + 2); };
const phone = (BOARD_HTML.match(/@media \(max-width:760px\)\{\/\* P170[^]*?\}\}/) || [""])[0];

test("on a phone the kind is one dropdown, so no chip is ever cut mid-word", () => {
  const c = fn("captureBox");
  assert.match(c, /el\("select", \{ class: "kindsel", "aria-label": "What is it" \}\)/);
  assert.match(c, /kindSel\.value = kind;/);
  assert.match(c, /el\("div", \{ class: "caprow" \+ \(kind === "auto" \? " quiet" : ""\) \}, kindSel, chips, kind === "auto" \? more : null, pick\.btn, pick\.input, pick\.rec, send\)/);
  assert.match(BOARD_HTML, /\.kindsel\{display:none\}/);
  assert.match(phone, /\.caprow \.kinds\{display:none\}\.caprow \.kindsel\{display:block;/);
});

test("on a phone the words lead and the step buttons follow", () => {
  assert.match(phone, /\.qtitle\{font-size:20px\}/);
  assert.match(phone, /\.qsteps,\.qhow,\.mysteps \.steptext,\.qbody \.qwhy\{font-size:16px/);
  assert.match(phone, /\.qcard\{font-size:14px;color:var\(--ink\)/);
  assert.match(phone, /\.qbody button\.small,\.stepacts button,\.sendbox \.attach\{min-height:34px!important;font-size:13px;padding:4px 10px\}/);
});

test("the send-back picker is a boxed dropdown with a chevron, grouped with the note in one block", () => {
  assert.match(BOARD_HTML, /\.sendbox\{[^}]*border:1px solid var\(--mist\)/);
  assert.match(BOARD_HTML, /\.sbto \.combo input\{[^}]*border:1px solid var\(--slate\)[^}]*background-image:/);
  const a = fn("askNode");
  assert.match(a, /box\.append\(back\.chips, note, [\s\S]*?el\("div", \{ class: "sbrow" \}, back\.to, back\.pick\.btn, back\.pick\.input, back\.pick\.rec\), back\.pick\.list\)/);
  assert.match(fn("sendBack"), /el\("label", \{ class: "f inline sbto" \}/);
});

test("send back carries photos, videos and voice notes, and so does an answer", () => {
  const s = fn("sendBack");
  assert.match(s, /const pick = picker\("Add photo or video"\); text\.addEventListener\("paste", pick\.paste\);/);
  assert.match(s, /const files = pick\.count\(\) \? await uploadAll\(x\.card_id, pick\.take\(\), pick\) : \[\]; if \(files === null\) \{ send\.disabled = false; return; \}/);
  assert.match(s, /body: \{ text: line, kind: "instruction", files, \.\.\.\(target \? \{ to: target \} : \{\}\) \}/);
  assert.match(s, /pick\.count\(\) \? "See the attached file\."/);
  const a = fn("askNode");
  assert.match(a, /if \(back\.pick\.count\(\)\) \{ const ids = await uploadAll\(x\.card_id, back\.pick\.take\(\), back\.pick\); if \(ids === null\) \{ btn\.disabled = false; return; \}/);
});

test("every picker has a voice note recorder, shown where the browser can record", () => {
  const r = fn("recorder");
  assert.match(r, /navigator\.mediaDevices\.getUserMedia\(\{ audio: true \}\)/);
  assert.match(r, /new MediaRecorder\(stream\)/);
  assert.match(r, /\.split\(";"\)\[0\]/);
  assert.match(r, /b\.hidden = !can;/);
  assert.match(fn("picker"), /rec: recorder\(add\)/);
  for (const f of ["replyBox", "messageBox"]) assert.match(fn(f), /pick\.btn, pick\.input, pick\.rec/);
  assert.match(fn("stepRow"), /send, pick\.btn, pick\.input, pick\.rec/);
});

test("/board serves the Board instead of Page not found", () => {
  const index = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(index, /\^\\\/\(board\|queue\|hub\|inbox/);
});

test("the card page keeps Detail behind Edit details and shows the Board's line when it has no summary", () => {
  const d = fn("drawPage");
  assert.match(d, /el\("details", \{ class: "facts" \}[^\n]*richField\("detail", "Detail", drawDetail, "detail", canEdit, HINT\.detail\)/);
  assert.doesNotMatch(d, /for \(const part of \[richField\("detail"/);
  assert.match(d, /placeholder: nextLine\(c\) \|\| "One line: where this stands"/);
  assert.match(fn("cardNode"), /const line = nextLine\(c\);/);
});

test("a status pill shows as picked the moment it is tapped, and a slower draw cannot undo it", () => {
  const p = fn("statusPills");
  assert.match(p, /for \(const b of row\.children\) b\.setAttribute\("aria-selected", String\(b\.dataset\.lane === queueFilter\)\);/);
  const q = fn("drawQueue");
  assert.match(q, /const mine = \+\+queueDraw;/);
  assert.match(q, /if \(mine !== queueDraw\) return;/);
});

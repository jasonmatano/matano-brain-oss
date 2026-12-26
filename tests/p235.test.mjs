// P235: an action's steps written as one paragraph show as one long step, not a list.
// 15 Dec, ask b179395c (card f5eb68ed): Host-CRM wrote five steps as one line, so Sam got a paragraph
// with a single Done box instead of a clean list of steps he can tick off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";
import { cleanAsk } from "../src/asks.js";

const PARA = "Open crm-staging.northwindit.com/sites. Each business is one row, sorted by what needs you next, with Status and Email. Click a row: the business opens on its Sites tab with Approve and Send back at the top, the previews under them, and Next in queue in the header. Current site now shows the old site screenshots. These are staging test records, so approving or sending there touches no real business.";
const ask = (how) => ({ kind: "action", text: "Try the new spec site queue on staging and press Done.", then: "Host-CRM makes any changes you type, then ships it.", how });

test("the Brain refuses an action whose steps are one paragraph", () => {
  assert.throws(() => cleanAsk(ask(PARA)), /one step per line/);
});

test("the same steps one per line, or a short one line step, still go in", () => {
  assert.ok(cleanAsk(ask(PARA.split(/(?<=\.) (?=[A-Z])/).map((s, i) => `${i + 1}. ${s}`).join("\n"))));
  assert.ok(cleanAsk(ask("Open the Wix dashboard for Dr. Lee and press Publish. Then press Done.")));
});

const CMD = BOARD_JS.slice(BOARD_JS.indexOf("const CMD_START = "), BOARD_JS.indexOf("const URL_RE = "));
const steps = () => {
  const src = BOARD_JS.slice(BOARD_JS.indexOf('const DONE_STEP = "Done: step "'), BOARD_JS.indexOf("function stepRow("));
  return new Function("const STEP_HEAD = /^[A-Z]{2,}\\b(?![a-z])/; const BT = String.fromCharCode(96);" + CMD + src + "; return { groupSteps, stepLines };")();
};

test("an ask already written as one paragraph shows one step per sentence", () => {
  const { stepLines } = steps();
  const out = stepLines(PARA);
  assert.equal(out.length, 5);
  assert.equal(out[0], "Open crm-staging.northwindit.com/sites.");
  assert.equal(out[4], "These are staging test records, so approving or sending there touches no real business.");
});

test("titles and initials do not split a sentence, and lines already split stay as they are", () => {
  const { stepLines } = steps();
  assert.deepEqual(stepLines("Call Dr. Lee at J. P. Morgan. Ask for the file. Press Done."), ["Call Dr. Lee at J. P. Morgan.", "Ask for the file.", "Press Done."]);
  assert.deepEqual(stepLines("1. Open it. Look. Check.\n2. Press Done."), ["Open it. Look. Check.", "Press Done."]);
  assert.deepEqual(stepLines("Open it and press Done. Then wait."), ["Open it and press Done. Then wait."]);
});

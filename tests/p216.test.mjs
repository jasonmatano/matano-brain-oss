// P216: a command on its own line under a numbered step belongs to that step, drawn there as a copy box.
// 10 Dec, ask 069bd4d9 (card 3311483f): step 2 said "run the command below", and the wrangler command
// became a step of its own, so Sam saw a step with no box and a stray step after it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

const CMD = BOARD_JS.slice(BOARD_JS.indexOf("const CMD_START = "), BOARD_JS.indexOf("const URL_RE = "));
const steps = () => {
  const src = BOARD_JS.slice(BOARD_JS.indexOf('const DONE_STEP = "Done: step "'), BOARD_JS.indexOf("function stepRow("));
  return new Function("const STEP_HEAD = /^[A-Z]{2,}\\b(?![a-z])/; const BT = String.fromCharCode(96);" + CMD + src + "; return { groupSteps, stepLines };")();
};

const HOW = [
  "1. In the Brain, make a new token with scope cards. Name it \"CRM staging Send back\".",
  "2. On Host, in ~/projects/northwindit, run the command below and paste the token when it prompts. Do not paste it in the Brain.",
  "npx wrangler secret put SITEPACKAGE_BRAIN_TOKEN --name northwindit-staging",
  "3. Press Done here.",
  "Staging uses this key only for Send back (#2459), so nothing else on staging writes to the Brain.",
].join("\n");

test("a command line under a numbered step is a copy box inside that step, not a step of its own", () => {
  const { groupSteps, stepLines } = steps();
  const items = groupSteps(stepLines(HOW));
  assert.equal(items.length, 4);
  assert.match(items[1].text, /^On Host/);
  assert.deepEqual(items[1].subs, ["\u0001npx wrangler secret put SITEPACKAGE_BRAIN_TOKEN --name northwindit-staging"]);
  assert.equal(items[2].text, "Press Done here.");
});

test("steps that are not numbered keep each command line as its own step", () => {
  const { groupSteps, stepLines } = steps();
  const items = groupSteps(stepLines("Open a terminal on Host.\nnpx wrangler deploy\nPress Done."));
  assert.deepEqual(items.map((x) => x.text), ["Open a terminal on Host.", "npx wrangler deploy", "Press Done."]);
});

test("a plain sentence under a numbered step is still its own line", () => {
  const { groupSteps, stepLines } = steps();
  const items = groupSteps(stepLines("1. Open the page.\nCheck the header.\n2. Done."));
  assert.deepEqual(items.map((x) => x.text), ["Open the page.", "Check the header.", "Done."]);
});

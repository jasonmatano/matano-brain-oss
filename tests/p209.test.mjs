// P209: text a person pastes or types, written in an ask's steps, gets a box with a Copy button.
// 8 Dec, ask fd862de5: step 3 held a prompt to paste with no easy way to copy it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

const steps = () => {
  const src = BOARD_JS.slice(BOARD_JS.indexOf('const DONE_STEP = "Done: step "'), BOARD_JS.indexOf("function stepRow("));
  return new Function("const STEP_HEAD = /^[A-Z]{2,}\\b(?![a-z])/; const BT = String.fromCharCode(96);" + BOARD_JS.slice(BOARD_JS.indexOf("const CMD_START = "), BOARD_JS.indexOf("const URL_RE = ")) + src + "; return { groupSteps, stepLines };")();
};
// richLine with a stand in for the page: a copy box comes back as { box: text }, plain text as itself.
const lines = () => {
  const src = BOARD_JS.slice(BOARD_JS.indexOf("const BT = String.fromCharCode(96);"), BOARD_JS.indexOf("const clear = (e) =>"))
    .replace(/function copyCode\(code, block\) \{[\s\S]*?\n\}\n/, "function copyCode(code, block) { return { box: code }; }\n");
  return new Function("const el = () => ({}); const toast = () => {}; const link = (h, t) => t;" + src + "; return { richLine, rich };")();
};
const boxes = (parts) => parts.filter((p) => p && typeof p === "object" && "box" in p).map((p) => p.box);

test("the lines after a numbered \"Paste this:\" step are one block to copy, under that step", () => {
  const { groupSteps, stepLines } = steps();
  const how = [
    "1. Open Cursor and go to the Grok Bot chat.",
    "2. Paste this:",
    "Check in on the Brain as Grok Bot and claim card ea6e8417.",
    "Contact no client.",
    "3. Press Done here.",
  ].join("\n");
  const items = groupSteps(stepLines(how));
  assert.deepEqual(items.map((x) => x.text), ["Open Cursor and go to the Grok Bot chat.", "Paste this:", "Press Done here."]);
  assert.deepEqual(items[1].subs, ["\u0001Check in on the Brain as Grok Bot and claim card ea6e8417.\nContact no client."]);
});

test("an unnumbered \"Paste this:\" line boxes only the one line after it", () => {
  const { groupSteps, stepLines } = steps();
  const items = groupSteps(stepLines("Open the chat.\nPaste this:\nHello there.\nPress Done."));
  assert.deepEqual(items.map((x) => x.text), ["Open the chat.", "Paste this:", "Press Done."]);
  assert.deepEqual(items[1].subs, ["\u0001Hello there."]);
});

test("a step with no paste words keeps its lines as steps, and a fenced block still works after a paste line", () => {
  const { groupSteps, stepLines } = steps();
  assert.deepEqual(groupSteps(stepLines("1. Open the page:\nCheck the header.\n2. Done.")).map((x) => x.text), ["Open the page:", "Check the header.", "Done."]);
  const f = "```";
  const items = groupSteps(stepLines(["1. Paste this, once:", f, "Hi,", "", "Thanks", f, "2. Done."].join("\n")));
  assert.deepEqual(items[0].subs, ["\u0001Hi,\n\nThanks"]);
  assert.equal(items.length, 2);
});

test("\"Type: words\" and \"Paste this: words\" box the words; Type \"words\" boxes the quoted words", () => {
  const { richLine } = lines();
  assert.deepEqual(boxes(richLine("Type: merge brain #409 to staging and release it")), ["merge brain #409 to staging and release it"]);
  assert.deepEqual(boxes(richLine("Paste this: Check in on the Brain as Grok Bot.")), ["Check in on the Brain as Grok Bot."]);
  assert.deepEqual(boxes(richLine("Type \"merge brain #409 to staging and release it\" in the Brain-Build cloud session chat.")), ["merge brain #409 to staging and release it"]);
  // Not text to paste: these stay plain.
  assert.deepEqual(boxes(richLine("Reply: the line from step 1, and whether 3CX rang and dialed.")), []);
  assert.deepEqual(boxes(richLine("Type any changes here, or press Done.")), []);
  assert.deepEqual(boxes(richLine("Open the Rowan Law sample: grayscale photo hero.")), []);
  // A command still boxes as before.
  assert.deepEqual(boxes(richLine("Run: npx wrangler deploy")), ["npx wrangler deploy"]);
  new Function(BOARD_JS);
});

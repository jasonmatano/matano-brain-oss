// P174 (card 7fd9284b, Helper2 log 17808): the Your reply box, the step boxes and the message box said "Add photo" though
// every picker takes videos (and voice notes and PDFs) too. Each attach button now says what it takes.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

test("no attach button says photo only; the pickers all take video", () => {
  assert.doesNotMatch(BOARD_JS, /picker\("Add photo"\)/);
  assert.equal((BOARD_JS.match(/picker\("Add photo or video"\)/g) || []).length, 4);
  assert.match(BOARD_JS, /const FILE_TYPES = \[[^\]]*"video\/mp4"/);
});

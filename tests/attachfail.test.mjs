// P152 (card 0fb3f3b6, Sam 3 Dec): Sam twice pressed Done with "See the attached file", and no file reached the card.
// No upload even reached the server's event log: a file over the size limit (95 MB for a video; an iPhone screen
// recording passes that easily) is refused before anything is recorded. The page showed a toast for a moment and
// sent the Done anyway, with the words "See the attached file." Now the size is checked when the file is picked,
// and if any upload fails nothing is sent: the files go back in the box and the button comes back.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";
import { TYPES } from "../src/files.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("function " + name + "(")); return s.slice(0, s.indexOf("\n}\n") + 2); };

test("the page knows the server's size limits, from the same table", () => {
  const m = BOARD_JS.match(/const FILE_MAX = (\{[^}]*\});/);
  assert.ok(m, "FILE_MAX is on the page");
  assert.deepEqual(JSON.parse(m[1]), TYPES);
});

test("a file over its limit is refused when picked, with its size and the limit", () => {
  const add = fn("picker");
  assert.match(add, /f\.size > FILE_MAX\[t\]/);
  assert.match(add, /MB\. The Brain takes /);
});

test("uploadAll gives null when any file fails, and puts the failed files back in the box", () => {
  const body = fn("uploadAll");
  assert.match(body, /function uploadAll\(cardId, files, pick\)/);
  assert.match(body, /if \(failed\.length\) \{[^}]*pick\.add\(failed\)[^}]*return null; \}/);
});

test("every box that sends a line with files stops when an upload failed", () => {
  const calls = BOARD_JS.match(/const files = [^;\n]*uploadAll\([^\n]*/g) || [];
  assert.ok(calls.length >= 4, "the step result, step question, reply and message boxes");
  for (const c of calls) assert.match(c, /if \(files === null\)/, c);
});

// P133 (card 9fb04b4f): P130 made Send to a type-to-search box. It is styled like the other fields, not left as a
// bare browser box.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML } from "../src/board.js";

test("the Send to box is styled like the other fields", () => {
  assert.match(BOARD_HTML, /\.sendto select,\.sendto input\{font:inherit;font-size:16px;color:var\(--ink\);background:var\(--card\);border:1px solid var\(--mist\);border-radius:8px;padding:6px 10px;min-width:240px;max-width:100%\}/);
});

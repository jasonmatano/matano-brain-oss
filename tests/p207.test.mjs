// P207 (card 4b6555ab, 8 Dec): the Heavy reads kept at 05:00:11 and 05:00:14 were the watcher's poll on the
// five-minute beat. On that beat the poll also runs askAboutChatCards (through watchStatus) and failOver, and each
// built the wake list again, so the inbox's scan of every instruction line (about 8,900 rows) ran three times in one
// request. The poll now builds the list once for both sweeps, and once more for its answer only after they ran.
import test from "node:test";
import assert from "node:assert/strict";
import { database, d1, seedAgents } from "./helpers/d1.mjs";
import { forgetKept } from "../src/db.js";

const SCAN = /FROM card_log l JOIN cards c ON c\.tenant_id = \?1 AND c\.id = l\.card_id WHERE l\.tenant_id = \?1 AND l\.kind = 'instruction'/;

test("a poll on the five-minute beat scans the instruction lines at most twice", async () => {
  forgetKept();
  const d = database();
  d.prepare("INSERT OR IGNORE INTO tenants (id, name) VALUES ('northwind', 'Acme Group')").run();
  seedAgents(d, ["Builder", "Quiet"]);
  let scans = 0;
  const env = { DB: d1(d, { onPrepare: (sql) => { if (SCAN.test(sql)) scans++; } }), DEV_AUTH: "1" };
  const { respond } = await import("../src/index.js");
  const real = Date.now;
  // Inside the first 65 seconds of a five-minute slot, where the sweeps run.
  const beat = Math.floor(real() / 300000) * 300000 + 1000;
  Date.now = () => beat;
  try {
    const r = await respond(new Request("https://brain.test/api/wake?agents=Builder&instance=host:1", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "watcher", "x-brain-role": "assistant" } }), env);
    assert.equal(r.status, 200);
  } finally { Date.now = real; }
  assert.ok(scans >= 1, "the poll never read the inbox");
  assert.ok(scans <= 2, `the instruction lines were scanned ${scans} times in one poll`);
});

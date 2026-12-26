// P217 (10 Dec): the Heavy reads kept at 19:35:40 and 19:35:44 were again the watcher's poll on the five-minute
// beat: 51,026 rows, the inbox's scan of the instruction lines twice. P207 built the wake list once for the sweeps and
// once more for the answer. The answer now reuses the sweeps' list when they wrote nothing (no new event), and builds
// it again only when they changed something, so a handed or moved card is never answered from a stale list.
import test from "node:test";
import assert from "node:assert/strict";
import { database, d1, seedAgents } from "./helpers/d1.mjs";
import { forgetKept } from "../src/db.js";

const SCAN = /FROM card_log l JOIN cards c ON c\.tenant_id = \?1 AND c\.id = l\.card_id WHERE l\.tenant_id = \?1 AND l\.kind = 'instruction'/;
const HEADERS = { "x-brain-tenant": "northwind", "x-brain-actor": "watcher", "x-brain-role": "assistant" };

async function beatPoll(env) {
  const { respond } = await import("../src/index.js");
  const real = Date.now;
  // Inside the first 65 seconds of a five-minute slot, where the sweeps run.
  const beat = Math.floor(real() / 300000) * 300000 + 1000;
  Date.now = () => beat;
  try {
    const r = await respond(new Request("https://brain.test/api/wake?agents=Builder&instance=host:1", { headers: HEADERS }), env);
    assert.equal(r.status, 200);
    return await r.json();
  } finally { Date.now = real; }
}

test("a beat poll whose sweeps write nothing scans the instruction lines once", async () => {
  forgetKept();
  const d = database();
  d.prepare("INSERT OR IGNORE INTO tenants (id, name) VALUES ('northwind', 'Acme Group')").run();
  seedAgents(d, ["Builder", "Quiet"]);
  let scans = 0;
  const env = { DB: d1(d, { onPrepare: (sql) => { if (SCAN.test(sql)) scans++; } }), DEV_AUTH: "1" };
  const body = await beatPoll(env);
  assert.ok(Array.isArray(body.agents), "the answer has no wake list");
  assert.equal(scans, 1, `the instruction lines were scanned ${scans} times in one quiet poll`);
});

test("a beat poll whose sweeps wrote something answers from a fresh list", async () => {
  forgetKept();
  const d = database();
  d.prepare("INSERT OR IGNORE INTO tenants (id, name) VALUES ('northwind', 'Acme Group')").run();
  seedAgents(d, ["Builder", "Quiet"]);
  let scans = 0;
  // Stands in for a sweep that wrote: the first newest-event read after the list is built sees one more event.
  let built = false, bumped = false;
  const env = { DB: d1(d, { onPrepare: (sql) => {
    if (SCAN.test(sql)) { scans++; built = true; }
    if (built && !bumped && /SELECT MAX\(id\) AS id FROM events WHERE tenant_id = \?1/.test(sql)) {
      bumped = true;
      d.prepare("INSERT INTO events (tenant_id, subject, actor, actor_kind, kind, state, changes_json) VALUES ('northwind', 'card', 'brain', 'assistant', 'note', 'done', '{}')").run();
    }
  } }), DEV_AUTH: "1" };
  await beatPoll(env);
  assert.ok(bumped, "the poll never compared the newest event");
  assert.equal(scans, 2, `a poll after a sweep wrote scanned the instruction lines ${scans} times, not twice`);
});

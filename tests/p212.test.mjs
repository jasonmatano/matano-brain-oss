// P212 (card b36a3e62, 8 Dec): the inbox read every instruction line ever written (about 9,000 rows, several times per
// wake) to find the few still unanswered, which made most of the Heavy read errors. Sam chose a 30 day window
// (ask df041974): an instruction older than INSTRUCTION_DAYS leaves the inbox, and card_log_instruction (tenant_id, at)
// reads only the lines inside it.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { inbox, INSTRUCTION_DAYS } from "../src/cards.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const stamp = (ms) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const SCAN = /FROM card_log l JOIN cards c ON c\.tenant_id = \?1 AND c\.id = l\.card_id WHERE l\.tenant_id = \?1 AND l\.kind = 'instruction'/;

function seeded(now) {
  const { d, env } = world(); seedAgents(d, ["Builder"]);
  d.prepare("INSERT INTO cards (tenant_id, id, title, lane, owner) VALUES ('northwind', 'c1', 'Old and new', 'progress', 'Builder')").run();
  const put = d.prepare("INSERT INTO card_log (tenant_id, card_id, text, actor, at, actor_kind, kind) VALUES ('northwind', 'c1', ?, 'sam@northwindit.com', ?, 'person', 'instruction')");
  put.run("From last quarter", stamp(now - (INSTRUCTION_DAYS + 5) * 86400000));
  put.run("From this week", stamp(now - 2 * 86400000));
  return { d, db: tenantDb(env.DB, "northwind") };
}

test("the inbox holds unanswered instructions from the last 30 days, and drops older ones", async () => {
  assert.equal(INSTRUCTION_DAYS, 30);
  const now = Date.parse("2026-12-08T18:00:00Z");
  const { db } = seeded(now);
  assert.deepEqual((await inbox(db, { now })).map((i) => i.text), ["From this week"]);
  assert.deepEqual((await inbox(db, { agent: "Builder", since: "", now })).map((i) => i.text), ["From this week"]);
});

test("the instruction scan reads only the window's lines, through card_log_instruction", async () => {
  const now = Date.now();
  const { d, db } = seeded(now);
  const seen = [];
  await inbox({ ...db, all: async (sql, ...b) => { seen.push([sql, b]); return db.all(sql, ...b); } }, { limit: 200 });
  const scan = seen.find(([sql]) => SCAN.test(sql));
  assert.ok(scan, "the instruction scan was not seen");
  const plan = d.prepare(`EXPLAIN QUERY PLAN ${scan[0]}`).all("northwind", ...scan[1]).map((r) => r.detail).join(" | ");
  assert.match(plan, /SEARCH l USING INDEX card_log_instruction \(tenant_id=\? AND at>\?\)/, plan);
});

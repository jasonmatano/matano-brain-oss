// The export is the whole board: it used to stop at 1000 cards without a word, and took four statements a card.
import test from "node:test";
import assert from "node:assert/strict";
import { exportJson, getCard } from "../src/cards.js";
import { dbFor, metered, meterOf } from "../src/db.js";
import { world } from "./helpers/d1.mjs";

test("an export has every card and every line of its log, in a few statements", async () => {
  const { d, env } = world();
  d.prepare("INSERT INTO tenants (id, name) VALUES ('other', 'Other')").run();
  const card = d.prepare("INSERT INTO cards (id, tenant_id, lane, title, updated_by) VALUES (?, ?, ?, ?, 'sam')");
  const line = d.prepare("INSERT INTO card_log (tenant_id, card_id, at, text, actor) VALUES (?, ?, ?, ?, 'sam')");
  for (let i = 0; i < 1100; i++) {
    card.run(`c${i}`, "acme", i % 2 ? "queued" : "done", `Card ${i}`);
    // The later line is written first, as an import can do.
    for (const day of ["03", "01", "02"]) line.run("acme", `c${i}`, `2026-12-${day} 09:00:00`, `${i} on ${day}`);
  }
  card.run("theirs", "other", "queued", "Not ours"); line.run("other", "theirs", "2026-12-01 09:00:00", "secret of theirs");
  const asked = [], prepare = env.DB.prepare; env.DB.prepare = (sql) => (asked.push(sql), prepare.call(env.DB, sql));
  const m = metered(env), out = await exportJson(dbFor(m, "acme"));
  assert.equal(new Set(out.cards.map((c) => c.id)).size, 1100);
  assert.equal(out.cards.length, 1100);
  for (const c of out.cards) assert.deepEqual(c.log.map((l) => l.text.slice(-2)), ["01", "02", "03"], c.id);
  assert.doesNotMatch(JSON.stringify(out), /theirs/);
  const { events, ...one } = await getCard(dbFor(env, "acme"), "c7");
  assert.deepEqual(out.cards.find((c) => c.id === "c7"), one);
  assert.ok(meterOf(m).statements < 12, `${meterOf(m).statements} statements`);
  // Each page of the log starts where the last one ended, and does not read the whole log again.
  const plan = d.prepare("EXPLAIN QUERY PLAN " + asked.find((q) => /FROM card_log .*id > \?2/.test(q)).replace(/\?\d+/g, "?")).all("acme", 1).map((r) => r.detail).join("; ");
  assert.match(plan, /PRIMARY KEY \(rowid>\?\)/); assert.doesNotMatch(plan, /TEMP B-TREE/);
});

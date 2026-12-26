// P221 (11 Dec): the Heavy reads kept at 15:05 and 15:20 were the watcher's beat poll again, now at 50,049 rows. Most
// of it was the inbox's scan of the last 30 days of instruction lines (11,010 rows). Each line looked up the event that
// wrote it with MAX(id) over every earlier event on its card, and its fallback did the same, so a busy card cost
// hundreds of rows per line. Both now take the newest match through an index and stop at the first row.
import test from "node:test";
import assert from "node:assert/strict";
import { database, d1, seedAgents } from "./helpers/d1.mjs";
import { forgetKept } from "../src/db.js";

const SCAN = /FROM card_log l JOIN cards c ON c\.tenant_id = \?1 AND c\.id = l\.card_id WHERE l\.tenant_id = \?1 AND l\.kind = 'instruction'/;

async function scanSql() {
  forgetKept();
  const d = database();
  d.prepare("INSERT OR IGNORE INTO tenants (id, name) VALUES ('northwind', 'Acme Group')").run();
  seedAgents(d, ["Builder"]);
  let sql = null;
  const { inbox } = await import("../src/cards.js");
  const { dbFor } = await import("../src/db.js");
  const env = { DB: d1(d, { onPrepare: (s) => { if (SCAN.test(s)) sql = s; } }), DEV_AUTH: "1" };
  await inbox(dbFor(env, "northwind"));
  assert.ok(sql, "the inbox never scanned the instruction lines");
  return { d, sql };
}

test("each instruction finds its own event by the newest match, not by reading the card's whole history", async () => {
  const { d, sql } = await scanSql();
  const rows = d.prepare("EXPLAIN QUERY PLAN " + sql).all("northwind", "2026-01-01 00:00:00");
  const plan = rows.map((r) => r.detail);
  // The line's own note event: searched by card and actor through the note index, newest first.
  assert.ok(plan.some((p) => /USING (COVERING )?INDEX events_card_note \(tenant_id=\? AND card_id=\? AND actor=\? AND at<\?\)/.test(p)),
    "the line's event is not looked up through events_card_note:\n" + plan.join("\n"));
  // No lookup aggregates over a range: MAX() reads every row in it, LIMIT 1 in index order reads one.
  assert.ok(!/SELECT MAX\([xy]\.id\)/.test(sql), "a line's event is still found with MAX() over the card's events");
  // The outer ORDER BY l.id may sort (parent 0); a lookup inside a subquery must not.
  assert.ok(!rows.some((r) => r.parent !== 0 && /TEMP B-TREE/.test(r.detail)), "a lookup sorts instead of reading in index order:\n" + plan.join("\n"));
});

test("an instruction answered after it is still handled, and one answered before it is not", async () => {
  forgetKept();
  const d = database();
  d.prepare("INSERT OR IGNORE INTO tenants (id, name) VALUES ('northwind', 'Acme Group')").run();
  seedAgents(d, ["Builder"]);
  const { dbFor } = await import("../src/db.js");
  const { inbox } = await import("../src/cards.js");
  const db = dbFor({ DB: d1(d), DEV_AUTH: "1" }, "northwind");
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  d.prepare("INSERT INTO cards (tenant_id, id, title, lane, owner, version) VALUES ('northwind', 'c1', 'One', 'progress', 'Builder', 1)").run();
  d.prepare("INSERT INTO cards (tenant_id, id, title, lane, owner, version) VALUES ('northwind', 'c2', 'Two', 'progress', 'Builder', 1)").run();
  const ev = (card, actor, kind, text, at) => d.prepare("INSERT INTO events (tenant_id, card_id, subject, actor, actor_kind, kind, state, changes_json, at) VALUES ('northwind', ?, 'card', ?, ?, ?, 'done', ?, ?)")
    .run(card, actor, actor === "sam" ? "person" : "assistant", kind, JSON.stringify({ text }), at);
  const line = (card, actor, kind, text, at) => d.prepare("INSERT INTO card_log (tenant_id, card_id, actor, actor_kind, kind, text, at) VALUES ('northwind', ?, ?, ?, ?, ?, ?)")
    .run(card, actor, actor === "sam" ? "person" : "assistant", kind, text, at);
  // c1: an assistant update in the same second but before the instruction does not answer it.
  ev("c1", "Builder", "update", "", now); ev("c1", "sam", "note", "do it", now); line("c1", "sam", "instruction", "do it", now);
  // c2: the instruction, then an assistant update after it in the same second, answers it.
  ev("c2", "sam", "note", "go", now); line("c2", "sam", "instruction", "go", now); ev("c2", "Builder", "update", "", now);
  const open = (await inbox(db)).map((i) => i.card_id);
  assert.deepEqual(open, ["c1"]);
});

// P206 (card 4b6555ab, 7 Dec): every new log line first counts the writer's lines in the last minute (the rate limit),
// and that count walked the whole card log (about 15 thousand rows) for each line written. card_log_actor
// (tenant_id, actor, at) answers it from the writer's last minute of lines.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, addNote } from "../src/cards.js";
import { world, seedAgents } from "./helpers/d1.mjs";

test("the per-minute line count reads only the writer's recent lines", async () => {
  const { d, env } = world(); seedAgents(d, ["Builder"]);
  const db = tenantDb(env.DB, "northwind");
  const who = { name: "Builder via Claude", kind: "assistant", agent: "Builder" };
  const card = await createCard(db, who, { title: "T", lane: "inbox" });
  const seen = [];
  await addNote({ ...db, first: async (sql, ...b) => { seen.push(sql); return db.first(sql, ...b); } }, who, card.id, "hello");
  const sql = seen.find((s) => /COUNT\(\*\) AS n FROM card_log/.test(s));
  assert.ok(sql, "no rate count seen");
  const plan = d.prepare(`EXPLAIN QUERY PLAN ${sql}`).all("northwind", "x").map((r) => r.detail).join(" | ");
  assert.match(plan, /SEARCH card_log USING (COVERING )?INDEX card_log_actor \(tenant_id=\? AND actor=\? AND at>\?\)/, plan);
});

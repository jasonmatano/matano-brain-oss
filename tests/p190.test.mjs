// P190 (card 6e5d326f, 7 Dec): the Brain handed Host-CRM's Outbound card to Brain-Build as "went quiet (no check-in
// for 6 hours)" while Host-CRM had written on cards five times in the half hour before. The hand over only read the
// last check-in. A session that wrote on any card within BACKUP_SILENT_MINUTES is at work, so its cards stay with it.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, getCard, addNote } from "../src/cards.js";
import { failOver } from "../src/backup.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" };
const ago = (m) => `datetime('now', '-${m} minutes')`;
function fresh() {
  const { d, env } = world();
  const put = (name, roles, seen) => d.prepare(`INSERT INTO agents (tenant_id, id, name, provider, roles_json, last_seen_at) VALUES ('northwind', ?, ?, 'claude', ?, ${ago(seen)})`).run("a-" + name, name, JSON.stringify(roles));
  put("Host-CRM", ["Engineer"], 360);   // no check-in for six hours
  put("Brain-Build", ["Engineer"], 2);  // live, same role
  return { d, db: tenantDb(env.DB, "northwind") };
}
const quiet = (d, id, m) => { d.prepare(`UPDATE cards SET updated_at = ${ago(m)} WHERE id = ?`).run(id); d.prepare(`UPDATE card_log SET at = ${ago(m)} WHERE card_id = ?`).run(id); d.prepare(`UPDATE events SET at = ${ago(m)} WHERE card_id = ?`).run(id); };

async function setUp(d, db) {
  const crm = { name: "sam via Claude", kind: "assistant", agent: "Host-CRM" };
  const held = await createCard(db, crm, { title: "Outbound: two mailboxes", owner: "Host-CRM", lane: "progress", action: "Close once the tests post" });
  await addNote(db, person, held.id, "Where does this stand?", { kind: "instruction" });
  quiet(d, held.id, 45);
  const other = await createCard(db, crm, { title: "Placement tests", owner: "Host-CRM", lane: "progress", action: "Run tests 68 and 69" });
  return { crm, held, other };
}

test("a session that wrote on another card in the last half hour keeps its quiet card, whatever its last check-in", async () => {
  const { d, db } = fresh();
  const { crm, held, other } = await setUp(d, db);
  await addNote(db, crm, other.id, "Test 68 sent to the seed list.");
  assert.deepEqual(await failOver(db), []);
  assert.equal((await getCard(db, held.id)).owner, "Host-CRM");
});

test("with no write of its own in the last half hour, the same session's card is still handed over", async () => {
  const { d, db } = fresh();
  const { crm, held, other } = await setUp(d, db);
  await addNote(db, crm, other.id, "Test 68 sent to the seed list.");
  quiet(d, other.id, 40);
  const moved = await failOver(db);
  assert.deepEqual(moved.map((m) => [m.card_id, m.to]).sort(), [[held.id, "Brain-Build"], [other.id, "Brain-Build"]].sort());
});

test("another agent writing on the same account does not count as this session at work", async () => {
  const { d, db } = fresh();
  const { held, other } = await setUp(d, db);
  await addNote(db, { name: "sam via Claude", kind: "assistant", agent: "Brain-Build" }, other.id, "Looked at this.");
  const moved = await failOver(db);
  assert.deepEqual(moved.map((m) => m.card_id), [held.id]);
});

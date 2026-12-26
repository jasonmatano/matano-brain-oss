// P183 (card 7b867aa9, Lead-Main 5 Dec 07:00Z and 08:00Z): the hourly nudge said "10 new items" and check_in right
// after returned nothing. The wake list counts parked and backlog cards past their revisit day (review_due, and for
// coordinators review_overdue and unowned ones), but check_in never listed them. Now check_in returns every card the
// wake list counts for that agent under to_revisit, with what to do, so a nudge always leads to something to act on.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { wakeList, checkIn } from "../src/work.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const bot = { name: "sam via Claude", kind: "assistant" };
const lead = { name: "sam via Claude", kind: "assistant", agent: "Lead" };
const codex = { name: "sam via Codex", kind: "assistant", agent: "Codex" };
const wakeIds = async (db, agent) => ((await wakeList(db)).agents.find((a) => a.agent === agent) || { items: [] }).items.filter((i) => i.card_id).map((i) => i.card_id).sort();

test("every card the wake list counts for an agent's revisit days is in that agent's check_in", async () => {
  const { d, env } = world();
  seedAgents(d, ["Codex", "Lead"]);
  d.prepare("UPDATE agents SET roles_json = '[\"Coordinator\"]' WHERE name = 'Lead'").run();
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-3 hours')").run();
  const db = tenantDb(env.DB, "northwind");
  const today = new Date().toISOString().slice(0, 10), ago = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const mk = (title, owner, lane, day) => createCard(db, bot, { title, owner, lane, review_on: day, waiting: owner ? "Apple review" : null, action: "Look again" }, { rules: false });
  const due = await mk("Due today", "Codex", "parked", today);
  const late = await mk("Three days late", "Codex", "parked", ago(3));
  const orphan = await mk("Nobody owns this", null, "backlog", today);
  const own = await mk("The lead's own", "Lead", "parked", ago(1));
  await mk("Not yet", "Codex", "parked", "2099-01-01");
  d.prepare("UPDATE cards SET updated_at = datetime('now', '-5 days')").run();
  d.prepare("UPDATE card_log SET at = datetime('now', '-5 days')").run();
  const wantLead = await wakeIds(db, "Lead"), wantCodex = await wakeIds(db, "Codex");
  assert.deepEqual(wantLead, [late.id, orphan.id, own.id].sort());
  assert.deepEqual(wantCodex, [due.id, late.id].sort());
  const l = await checkIn(db, lead, "Lead");
  assert.deepEqual((l.to_revisit || []).map((c) => c.id).sort(), wantLead, "a card the nudge counted is missing from check_in");
  assert.equal(l.to_revisit.find((c) => c.id === late.id).why, "overdue");
  assert.equal(l.to_revisit.find((c) => c.id === orphan.id).why, "no_owner");
  assert.equal(l.to_revisit.find((c) => c.id === own.id).why, "due");
  assert.match(l.do_now, /to_revisit/);
  const c = await checkIn(db, codex, "Codex");
  assert.deepEqual(c.to_revisit.map((x) => x.id).sort(), wantCodex);
  assert.ok(c.to_revisit.every((x) => x.why === "due" && x.review_on && x.version));
});

test("nothing past its day: no to_revisit and no revisit line in do_now", async () => {
  const { d, env } = world();
  seedAgents(d, ["Lead"]);
  d.prepare("UPDATE agents SET roles_json = '[\"Coordinator\"]' WHERE name = 'Lead'").run();
  const db = tenantDb(env.DB, "northwind");
  await createCard(db, bot, { title: "Later", owner: "Lead", lane: "parked", review_on: "2099-01-01", waiting: "x", action: "y" }, { rules: false });
  const l = await checkIn(db, lead, "Lead");
  assert.equal(l.to_revisit, undefined);
  assert.doesNotMatch(l.do_now || "", /to_revisit/);
});

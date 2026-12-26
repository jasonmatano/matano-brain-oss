// P74: nothing waits on the person unless it is in their queue. A card whose wait or next step says it needs the
// person, with no ask behind it, goes back to its owner to ask properly; asks left on finished cards are cleared.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, getCard, updateCard, addNote } from "../src/cards.js";
import { askPerson, listAsks, getCardWithAsks } from "../src/asks.js";
import { sweepUnasked } from "../src/unasked.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const bot = { name: "sam via Claude", kind: "assistant" };
const action = { kind: "action", text: "Paste back the price guide review block here", then: "Host-CRM updates the price guide.", how: "Open the review.\nPaste one line per entry." };
function fresh() {
  const { d, env } = world();
  seedAgents(d, ["Host-CRM", "Host-Funnels"]);
  d.prepare("INSERT OR IGNORE INTO members (tenant_id, email, name, role) VALUES ('northwind', 'sam@northwindit.com', 'Sam', 'owner')").run();
  return { d, db: tenantDb(env.DB, "northwind") };
}
const lines = async (db, id) => (await getCard(db, id)).log.filter((l) => l.actor === "Brain");

test("a card that waits on the person with no ask goes back to its owner, once a day; one with an ask, or waiting on a card that has one, does not", async () => {
  const { d, db } = fresh();
  const price = await createCard(db, bot, { title: "Price guide review", owner: "Host-CRM", lane: "parked", review_on: "2026-11-01", waiting: "Sam: the review session's paste-back block", action: "When Sam pastes the block, one PR" }, { rules: false });
  const yours = await createCard(db, bot, { title: "Cold mail for the cohort", owner: "Host-CRM", lane: "queued", waiting: "Your separate decision on starting cold mail for this cohort.", action: "Nothing for you right now." });
  const approval = await createCard(db, bot, { title: "Meta relaunch", owner: "Host-Funnels", lane: "progress", action: "Prepare the drafts, then wait for Sam's approval before publishing." });
  // Parked fixtures are cards parked before the park rule (src/cards.js parkGate), so they skip the write-time rules.
  // Not flagged: an ask is in the queue; waits on another card that has an open ask; parked until a later day; done.
  const asked = await createCard(db, bot, { title: "Asked already", owner: "Host-CRM", lane: "progress", waiting: "Sam's paste-back", action: "Ask" });
  await askPerson(db, bot, asked.id, [action]);
  d.prepare("UPDATE cards SET lane = 'progress' WHERE id = ?").run(asked.id); // an ask on a card back in Working still counts
  const onCard = await createCard(db, bot, { title: "Waits on the asked card", owner: "Host-CRM", lane: "staging", waiting: `Card ${asked.id.slice(0, 8)}, which waits on Sam's answer.`, action: "Ship after" });
  const later = await createCard(db, bot, { title: "The notes app", owner: "Host-CRM", lane: "parked", review_on: "2099-01-01", waiting: "Sam, 14 Nov: delay until Tuesday.", action: "On Tuesday ask Sam" }, { rules: false });
  const plain = await createCard(db, bot, { title: "Build the thing", owner: "Host-CRM", lane: "progress", action: "Build it on staging" });
  // Saying what the person already did is not waiting on them.
  const past = await createCard(db, bot, { title: "Funnels release", owner: "Host-Funnels", lane: "parked", review_on: "2026-11-01", waiting: "The first staging reconcile run at 05:15Z (a cron, not a person). Sam already approved the release (f6b64590).", action: "Read reconcile_daily, then push the tag" }, { rules: false });

  const r = await sweepUnasked(db);
  assert.deepEqual(r.sent.sort(), [price.id, yours.id, approval.id].sort());
  const [line] = await lines(db, price.id);
  assert.equal(line.to, "Host-CRM");
  assert.match(line.text, /^Waits on the person with nothing in their queue/);
  assert.match(line.text, /ask_person/);
  // Saying the person is not needed is not waiting on them (16 Nov, gts-ios-109).
  const notNeeded = await createCard(db, bot, { title: "iOS 1.0.9", owner: "Host-Funnels", lane: "parked", review_on: "2026-11-01", waiting: "Codex is finishing PR #848. Nothing needed from Sam until 1.0.9 is ready to release.", action: "When Codex says #848 is complete, review it" }, { rules: false });
  // None of these is nudged as waiting with no ask. (The asked card is moved into Needs you, P103, which is its own line.)
  for (const c of [asked, onCard, later, plain, past, notNeeded]) assert.equal((await lines(db, c.id)).filter((l) => /^Waits on the person/.test(l.text)).length, 0, c.title);
  // Once a day per card.
  assert.deepEqual((await sweepUnasked(db)).sent, []);
});

test("asks left open on a finished card are withdrawn, so they leave the person's queue", async () => {
  const { db } = fresh();
  const c = await createCard(db, bot, { title: "Funnel gate", owner: "Host-CRM", lane: "progress", action: "Check" });
  await askPerson(db, bot, c.id, [action]);
  const now = await getCard(db, c.id);
  await updateCard(db, bot, c.id, now.version, { lane: "done", summary: "The gate passed." });
  assert.equal((await listAsks(db)).length, 1, "the ask is still in the queue before the sweep");
  const r = await sweepUnasked(db);
  assert.equal(r.withdrawn, 1);
  assert.equal((await listAsks(db)).length, 0);
  assert.equal((await getCardWithAsks(db, c.id)).asks[0].state, "withdrawn");
  assert.equal((await getCard(db, c.id)).lane, "done", "the card stays done");
});

test("the Worker runs the sweep with the wake poll", async () => {
  const src = (await import("node:fs")).readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(src, /await sweepUnasked\(db\)\.catch\(/);
});

test("a step for the person written only in the newest log line goes back to the owner too, even when the card waits on another agent", async () => {
  // 27 Nov, 3CX card: "Sam's 3CX setup step comes next" was in a log line, waiting named Cowork-Web, and no ask was filed.
  const { db } = fresh();
  const pbx = await createCard(db, bot, { title: "New PBX", owner: "Host-CRM", lane: "progress", waiting: "Host-Funnels: install Tailscale and post the address", action: "Then SSH in" });
  await addNote(db, bot, pbx.id, "Droplet is up. The setup page is public until it is configured, so Sam's 3CX setup step comes next.");
  const told = await createCard(db, bot, { title: "Told already", owner: "Host-CRM", lane: "progress", action: "Build" });
  await addNote(db, bot, told.id, "Sam needs to approve the price before this ships.");
  await addNote(db, bot, told.id, "Built the page on staging; release next.");
  const past = await createCard(db, bot, { title: "History", owner: "Host-CRM", lane: "progress", action: "Build" });
  await addNote(db, bot, past.id, "Sam already approved the plan, so building now.");
  const r = await sweepUnasked(db);
  assert.deepEqual(r.sent, [pbx.id]);
  const [line] = await lines(db, pbx.id);
  assert.equal(line.to, "Host-CRM");
  assert.match(line.text, /log/);
});

test("a card whose ask is in the person's queue moves itself into Needs you, and Agents counts it as waiting on the person", async () => {
  // 3 Dec audit (card 9fb04b4f): the board, the card page and the counts disagreed. A card in Working had an ask in
  // Sam's queue, so My queue said 6, Needs you said 5, and Agents showed no waiting count for its owner.
  const { d, db } = fresh();
  const { listAgents } = await import("../src/work.js");
  const c = await createCard(db, bot, { title: "CRM revamp", owner: "Host-CRM", lane: "progress", action: "Build" });
  await askPerson(db, bot, c.id, [action]);
  d.prepare("UPDATE cards SET lane = 'progress' WHERE id = ?").run(c.id); // left in Working, as cards were before P91
  const waiting = async () => (await listAgents(db)).find((a) => a.name === "Host-CRM").waiting_on_a_person;
  assert.equal(await waiting(), 1, "Agents counts a card with an ask in the queue, whatever its lane");
  await sweepUnasked(db);
  const after = await getCard(db, c.id);
  assert.equal(after.lane, "needs");
  assert.ok(after.log.some((l) => l.actor === "Brain" && /Needs you/.test(l.text)));
  assert.equal(await waiting(), 1);
  // A card whose ask the person sent back stays with its owner until the ask comes back to the queue.
  const sent = await createCard(db, bot, { title: "Sent back", owner: "Host-CRM", lane: "progress", action: "Fix" });
  await askPerson(db, bot, sent.id, [action]);
  await addNote(db, { name: "sam", kind: "person" }, sent.id, "Sent back: About '" + action.text + "': wrong phone.", { kind: "instruction", to: "Host-CRM" });
  d.prepare("UPDATE cards SET lane = 'progress' WHERE id = ?").run(sent.id);
  await sweepUnasked(db);
  assert.equal((await getCard(db, sent.id)).lane, "progress");
});

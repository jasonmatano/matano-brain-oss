// Nothing idle (card dc0f3ebb, item 4): a nudge at 2 hours, the lead takes it 2 hours later, apps and long releases flagged.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tenantDb } from "../src/db.js";
import { createCard, getCard, updateCard, addNote, inbox } from "../src/cards.js";
import { askPerson } from "../src/asks.js";
import { pendCard } from "../src/pend.js";
import { sweepIdle, leadOf, IDLE_HOURS, FLAG_HOURS } from "../src/idle.js";
import { putSetting } from "../src/work.js";

const LEAD = "Main";
import { world, seedAgents } from "./helpers/d1.mjs";

const fresh = () => {
  const { d, env } = world();
  seedAgents(d, ["Builder", "Other", LEAD, "Codex app"]);
  d.prepare("UPDATE agents SET roles_json = '[\"Coordinator\"]' WHERE name = ?").run(LEAD);
  d.prepare("UPDATE agents SET provider = 'codex' WHERE name = 'Codex app'").run();
  return { d, env, db: tenantDb(env.DB, "northwind") };
};
const bot = (agent) => ({ name: "sam via Claude", kind: "assistant", agent });
const person = { name: "sam", kind: "person" };
// Everything written on a card so far happened `minutes` earlier.
const back = (d, id, minutes) => {
  const by = `-${minutes} minutes`;
  d.prepare("UPDATE events SET at = datetime(at, ?) WHERE card_id = ?").run(by, id);
  d.prepare("UPDATE card_log SET at = datetime(at, ?) WHERE card_id = ?").run(by, id);
  d.prepare("UPDATE cards SET created_at = datetime(created_at, ?), updated_at = datetime(updated_at, ?) WHERE id = ?").run(by, by, id);
};
const H = 60;
const brainLines = async (db, id) => (await getCard(db, id)).log.filter((l) => l.actor === "Brain");
const working = (db, owner = "Builder") => createCard(db, bot(owner), { title: "Build the thing", lane: "progress", owner, action: "Write the export and open the PR" });

test("an idle card's owner is told its next step at 2 hours, once, and it reaches the owner's inbox", async () => {
  const { d, db } = fresh();
  const c = await working(db);
  back(d, c.id, IDLE_HOURS * H - 5);
  assert.deepEqual(await sweepIdle(db), [], "nudged before 2 hours");
  back(d, c.id, 10);
  assert.deepEqual(await sweepIdle(db), [{ card_id: c.id, did: "nudge", to: "Builder" }]);
  const [line] = await brainLines(db, c.id);
  assert.equal(line.to, "Builder");
  assert.match(line.text, /^Idle: you have written nothing here for 2 hours\. Your next step: Write the export and open the PR\n.* In 2 more hours with nothing from you, it goes to Main\.$/s);
  assert.ok((await inbox(db, { agent: "Builder", since: "" })).some((i) => i.card_id === c.id && i.text.startsWith("Idle:")));
  assert.deepEqual(await sweepIdle(db), [], "nudged twice");
});

test("two hours after the nudge with nothing from the owner, the card goes to the lead; a word from the owner stops it", async () => {
  const { d, db } = fresh();
  const c = await working(db);
  back(d, c.id, IDLE_HOURS * H + 5);
  await sweepIdle(db);
  back(d, c.id, IDLE_HOURS * H - 10);
  assert.deepEqual(await sweepIdle(db), [], "taken before 2 hours after the nudge");
  back(d, c.id, 15);
  assert.deepEqual(await sweepIdle(db), [{ card_id: c.id, did: "reassign", from: "Builder", to: LEAD }]);
  const now = await getCard(db, c.id);
  assert.equal(now.owner, LEAD);
  assert.equal(now.lane, "queued");
  assert.match(now.action, /^Reassigned for idling: Builder wrote nothing for 4 hours\..* Its step was: Write the export and open the PR$/);
  const lines = await brainLines(db, c.id);
  assert.deepEqual(lines.slice(-2).map((l) => l.to), [LEAD, "Builder"]);
  // The lead was just given it, so it is not idle.
  assert.deepEqual(await sweepIdle(db), []);

  // The same again, but the owner writes after the nudge.
  const k = await working(db);
  back(d, k.id, IDLE_HOURS * H + 5);
  await sweepIdle(db);
  await addNote(db, bot("Builder"), k.id, "PR open, waiting on CI.");
  back(d, k.id, IDLE_HOURS * H - 30);
  assert.deepEqual(await sweepIdle(db), [], "the owner wrote, and it was still taken or nudged");
  assert.equal((await getCard(db, k.id)).owner, "Builder");
});

test("another agent's line, a person's or the Brain's does not count as the owner writing", async () => {
  const { d, db } = fresh();
  const c = await working(db);
  back(d, c.id, IDLE_HOURS * H + 5);
  await addNote(db, bot("Other"), c.id, "Looked at this.");
  await addNote(db, person, c.id, "How is it going?", { kind: "instruction" });
  assert.deepEqual((await sweepIdle(db)).map((x) => x.did), ["nudge"]);
});

test("a card in Needs you, Pending, Parked or Backlog is left alone, one the person sent back is not; the lead's own card is nudged but kept", async () => {
  const { d, db } = fresh();
  const asked = await working(db);
  await askPerson(db, bot("Builder"), asked.id, [{ kind: "action", text: "Record the 30 second thank-you video for the form pages", then: "The web engineer adds it.", how: "Record on your phone, landscape.\nUpload it to this card." }]);
  const pended = await working(db);
  await pendCard(db, person, pended.id, pended.version, new Date(Date.now() + 48 * 3600000).toISOString());
  const parked = await createCard(db, person, { title: "p", lane: "parked", owner: "Builder", waiting: "Letters mailed 19 Nov" });
  const backlog = await createCard(db, person, { title: "b", lane: "backlog", owner: "Builder" });
  for (const c of [asked, pended, parked, backlog]) back(d, c.id, 10 * H);
  assert.deepEqual(await sweepIdle(db), []);
  // The person sends the ask back: it stays open, the card is with its owner in Working, and the owner's silence counts.
  const sent = await getCard(db, asked.id);
  await updateCard(db, person, asked.id, sent.version, { lane: "progress" });
  back(d, asked.id, 3 * H);
  assert.deepEqual(await sweepIdle(db), [{ card_id: asked.id, did: "nudge", to: "Builder" }]);
  const mine = await working(db, LEAD);
  back(d, mine.id, IDLE_HOURS * H + 5);
  assert.deepEqual(await sweepIdle(db), [{ card_id: mine.id, did: "nudge", to: LEAD }]);
  assert.doesNotMatch((await brainLines(db, mine.id))[0].text, /it goes to/);
  back(d, mine.id, 3 * H);
  assert.deepEqual(await sweepIdle(db), []);
  assert.equal((await getCard(db, mine.id)).owner, LEAD);
});

test("an app's card is flagged to the lead after 12 hours, once, and never nudged or taken", async () => {
  const { d, db } = fresh();
  const c = await createCard(db, person, { title: "Ad review", lane: "queued", owner: "Codex app", action: "Review the ad" });
  back(d, c.id, 5 * H);
  assert.deepEqual(await sweepIdle(db), []);
  back(d, c.id, (FLAG_HOURS - 5) * H);
  assert.deepEqual(await sweepIdle(db), [{ card_id: c.id, did: "flag_app", to: LEAD }]);
  assert.match((await brainLines(db, c.id))[0].text, /^Idle on an app: Codex app has written nothing here for 12 hours/);
  back(d, c.id, 10 * H);
  assert.deepEqual(await sweepIdle(db), []);
  assert.equal((await getCard(db, c.id)).owner, "Codex app");
});

test("a card in Ready for release for 12 hours is flagged to the lead once, counted from when it got there", async () => {
  const { d, db } = fresh();
  const c = await working(db);
  back(d, c.id, 20 * H);
  // It reached Ready for release only now: the 20 hours in Working do not count.
  const s = await updateCard(db, bot("Builder"), c.id, (await getCard(db, c.id)).version, { lane: "staging", waiting: null });
  await addNote(db, bot("Builder"), c.id, "Release asked for on the export card.");
  back(d, c.id, 11 * H);
  // Its owner was nudged at 2 hours; the lead hears nothing yet.
  assert.deepEqual((await sweepIdle(db)).map((x) => x.did), ["nudge"]);
  await addNote(db, bot("Builder"), c.id, "Still waiting on the deploy window.");
  back(d, c.id, H + 5);
  assert.deepEqual(await sweepIdle(db), [{ card_id: c.id, did: "flag_staging", to: LEAD }], "the owner writing does not stop the release flag");
  assert.match((await brainLines(db, c.id)).find((l) => l.text.startsWith("Ready")).text, /^Ready for release over 12 hours: Builder holds it/);
  back(d, c.id, 5 * H);
  // Silent again for 5 hours with an idle line earlier today: the lead takes it. The stay itself is not flagged twice.
  assert.deepEqual((await sweepIdle(db)).map((x) => x.did), ["reassign"]);
  assert.ok(s.version);
});

test("the lead is the first registered agent in the workspace's leads list, else the Claude coordinator seen last", async () => {
  const { d, db } = fresh();
  seedAgents(d, ["Grok lead", "Second lead"]);
  d.prepare("UPDATE agents SET roles_json = '[\"Coordinator\"]', last_seen_at = datetime('now') WHERE name IN ('Grok lead', 'Second lead')").run();
  d.prepare("UPDATE agents SET provider = 'grok' WHERE name = 'Grok lead'").run();
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-1 hour') WHERE name = ?").run(LEAD);
  assert.equal(await leadOf(db), "Second lead", "not the Claude coordinator seen last");
  await putSetting(db, person, "leads", ["Gone", LEAD]);
  assert.equal(await leadOf(db), LEAD, "the leads list is not read, or an unregistered name is taken");
});

test("the watcher's poll runs the sweep", () => {
  assert.match(readFileSync(new URL("../src/index.js", import.meta.url), "utf8"), /\n\s+await sweepIdle\(db\)\.catch\(/);
});

// Item 5: the board's counts say what is really moving.
import { respond } from "../src/index.js";
import { idleCards } from "../src/idle.js";
import { BOARD_JS, BOARD_HTML } from "../src/board.js";

test("idle cards are marked with their hours by the sweep's rules, and the card list carries idle_hours", async () => {
  const { d, env, db } = fresh();
  const quietOne = await working(db), fresh1 = await working(db), staged = await createCard(db, bot("Builder"), { title: "Built", lane: "staging", owner: "Builder", action: "Ask for the release" });
  const waits = await createCard(db, bot("Builder"), { title: "Waits", lane: "progress", owner: "Builder", action: "Wait for the API card", waiting: fresh1.id.slice(0, 8) });
  for (const c of [quietOne, staged, waits]) back(d, c.id, 3 * H);
  back(d, fresh1.id, H);
  const idle = await idleCards(db);
  assert.deepEqual([...idle.keys()].sort(), [quietOne.id, staged.id].sort(), "the wrong cards are idle");
  assert.equal(idle.get(quietOne.id), 3);
  const r = await respond(new Request("https://brain.test/api/cards", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com", "x-brain-role": "owner" } }), env);
  const byId = new Map((await r.json()).cards.map((c) => [c.id, c]));
  assert.equal(byId.get(quietOne.id).idle_hours, 3);
  assert.equal("idle_hours" in byId.get(fresh1.id), false);
});

test("the board's header counts Working (owner wrote lately), Idle, Ready for release, Pending, Parked and Backlog", () => {
  assert.match(BOARD_HTML, /<p id="headline" aria-live="polite"><\/p><p id="counts"><\/p>/);
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function counts()"), BOARD_JS.indexOf("function dropTarget("));
  const labels = [...fn.matchAll(/\["([A-Z][a-z]+(?: [a-z]+)*)", n\(/g)].map((m) => m[1]);
  assert.deepEqual(labels, ["Working", "Idle", "Ready for release", "Snoozed", "Parked", "Backlog"]);
  assert.match(fn, /\["Working", n\(\(c\) => c\.lane === "progress" && !c\.idle_hours\)/, "Working counts idle cards");
  assert.match(fn, /\["Idle", n\(\(c\) => c\.idle_hours\)/);
  assert.match(BOARD_JS, /function headline\(\) \{[\s\S]*?counts\(\);\n\}/);
});

test("an owner told once today is not told again: a second quiet stretch goes to the lead at 4 hours, or is told the next day", async () => {
  const { d, db } = fresh();
  const c = await working(db);
  back(d, c.id, IDLE_HOURS * H + 5);
  await sweepIdle(db);
  await addNote(db, bot("Builder"), c.id, "On it.");
  back(d, c.id, IDLE_HOURS * H + 5);
  assert.deepEqual(await sweepIdle(db), [], "told twice in one day");
  back(d, c.id, IDLE_HOURS * H);
  assert.deepEqual((await sweepIdle(db)).map((x) => x.did), ["reassign"]);
  assert.match((await brainLines(db, c.id)).find((l) => l.to === LEAD).text, /wrote nothing here for 4 hours, after an idle line earlier today\./);
  // The lead's own card has nobody to go to: one line a day, however long it is quiet.
  const k = await working(db, LEAD);
  back(d, k.id, IDLE_HOURS * H + 5);
  assert.deepEqual((await sweepIdle(db)).filter((x) => x.card_id === k.id).map((x) => x.did), ["nudge"]);
  await addNote(db, bot(LEAD), k.id, "On it.");
  back(d, k.id, 20 * H);
  assert.deepEqual((await sweepIdle(db)).filter((x) => x.card_id === k.id), []);
  back(d, k.id, 5 * H);
  assert.deepEqual((await sweepIdle(db)).filter((x) => x.card_id === k.id).map((x) => x.did), ["nudge"]);
});

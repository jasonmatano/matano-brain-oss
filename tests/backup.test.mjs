// P72: either Claude account can carry on any job. A Claude session that goes silent while holding work has its
// cards handed to a live session with the same role, on either account; a person can hand one over at once.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, getCard, updateCard, addNote } from "../src/cards.js";
import { askPerson } from "../src/asks.js";
import { backupsFor, handToBackup, failOver, BACKUP_SILENT_MINUTES } from "../src/backup.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
const ago = (m) => `datetime('now', '-${m} minutes')`;
function fresh() {
  const { d, env } = world();
  const put = (name, provider, roles, seen) => d.prepare(`INSERT INTO agents (tenant_id, id, name, provider, roles_json, last_seen_at) VALUES ('northwind', ?, ?, ?, ?, ${seen === null ? "NULL" : ago(seen)})`).run("a-" + name, name, provider, JSON.stringify(roles));
  put("Host-CRM", "claude", ["Sales and CRM"], 90);          // silent: the one that went offline
  put("Business-CRM", "claude", ["Sales and CRM"], 5);       // live, same role, the other account
  put("Business-Old", "claude", ["Sales and CRM"], 300);     // same role but silent too
  put("Host-Web", "claude", ["Web"], 2);                     // live, other role
  put("Codex", "codex", ["Sales and CRM"], 1);               // live, same role, not Claude
  put("Business-Main", "claude", ["Coordinator"], 3);        // live coordinator
  return { d, db: tenantDb(env.DB, "northwind") };
}
const quiet = (d, id, m = 60) => { d.prepare(`UPDATE cards SET updated_at = ${ago(m)} WHERE id = ?`).run(id); d.prepare(`UPDATE card_log SET at = ${ago(m)} WHERE card_id = ?`).run(id); d.prepare(`UPDATE events SET at = ${ago(m)} WHERE card_id = ?`).run(id); };

test("a backup is a live Claude session with the card's role or the owner's role; a card with no match goes to a live coordinator", async () => {
  const { db } = fresh();
  assert.equal(BACKUP_SILENT_MINUTES, 30);
  const card = await createCard(db, bot, { title: "Fix the dial queue", owner: "Host-CRM", lane: "progress", action: "Fix it" });
  assert.deepEqual(await backupsFor(db, card), ["Business-CRM"]);
  const web = await createCard(db, bot, { title: "Hero image", owner: "Host-CRM", lane: "progress", action: "Swap it", role: "Web" });
  assert.deepEqual((await backupsFor(db, web)).slice(0, 2), ["Host-Web", "Business-CRM"]);
  const lone = await createCard(db, bot, { title: "Odd job", owner: "Host-Web", lane: "progress", action: "Do it", role: "Accounting" });
  assert.deepEqual(await backupsFor(db, lone), ["Business-Main"]);
});

test("a Claude session silent for 30 minutes with a card that has work and nothing to wait on gets that card handed to its backup", async () => {
  const { d, db } = fresh();
  const card = await createCard(db, bot, { title: "Fix the dial queue", owner: "Host-CRM", lane: "progress", action: "Fix the off by one in Dial" });
  // Something is waiting for the owner (Sam wrote on its card) and it has not answered: it is offline, not idle.
  await addNote(db, person, card.id, "Please finish the dial fix tonight", { kind: "instruction" });
  quiet(d, card.id);
  // Not handed over: waiting on a person, waiting on another card, a fresh card, or a session that is not Claude.
  const asked = await createCard(db, bot, { title: "Needs a decision", owner: "Host-CRM", lane: "progress", action: "Ask" });
  await askPerson(db, bot, asked.id, [{ kind: "action", text: "Send the licence quote email from your inbox", then: "It goes ahead.", how: "Open Outlook.\nSend it." }]);
  d.prepare("UPDATE cards SET lane = 'progress' WHERE id = ?").run(asked.id); // an ask on a card back in Working still waits on the person
  quiet(d, asked.id);
  const waits = await createCard(db, bot, { title: "Ships with the bundle", owner: "Host-CRM", lane: "staging", action: "Ship", waiting: card.id.slice(0, 8) });
  quiet(d, waits.id);
  const recent = await createCard(db, bot, { title: "Just written on", owner: "Host-CRM", lane: "progress", action: "Work" });
  const codex = await createCard(db, bot, { title: "Codex job", owner: "Codex", lane: "progress", action: "Work" });
  d.prepare(`UPDATE agents SET last_seen_at = ${ago(120)} WHERE name = 'Codex'`).run();
  quiet(d, codex.id);

  const moved = await failOver(db);
  assert.deepEqual(moved.map((m) => [m.card_id, m.from, m.to]), [[card.id, "Host-CRM", "Business-CRM"]]);
  const after = await getCard(db, card.id);
  assert.equal(after.owner, "Business-CRM");
  assert.equal(after.lane, "queued", "the backup has to claim it, so it waits in Ready, assigned");
  assert.match(after.action, /^Handed over from Host-CRM \(no check-in for \d+ (?:minutes|hours|days)\)\. Read the whole card, then continue: Fix the off by one in Dial/);
  // The backup is told, and so is the old owner for when it comes back.
  const lines = after.log.filter((l) => l.actor === "Brain");
  assert.ok(lines.some((l) => l.to === "Business-CRM" && /You hold this card now/.test(l.text)));
  assert.ok(lines.some((l) => l.to === "Host-CRM" && /Business-CRM holds this card now/.test(l.text)));
  for (const c of [asked, waits, recent, codex]) assert.equal((await getCard(db, c.id)).owner, c.owner, c.title);
  // Once handed over, it is not handed again within the hour, even if the backup goes quiet too.
  d.prepare(`UPDATE agents SET last_seen_at = ${ago(90)} WHERE name = 'Business-CRM'`).run();
  quiet(d, card.id, 40);
  assert.deepEqual(await failOver(db), []);
});

test("with no live backup nothing moves, and the card says so once", async () => {
  const { d, db } = fresh();
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-500 minutes') WHERE name IN ('Business-CRM', 'Business-Main')").run();
  const card = await createCard(db, bot, { title: "Fix the dial queue", owner: "Host-CRM", lane: "progress", action: "Fix it" });
  await addNote(db, person, card.id, "Please finish the dial fix tonight", { kind: "instruction" });
  quiet(d, card.id);
  assert.deepEqual(await failOver(db), []);
  assert.equal((await getCard(db, card.id)).owner, "Host-CRM");
});

test("a person hands a card to a backup at once, from any session, with the reason written on the card", async () => {
  const { db } = fresh();
  const card = await createCard(db, bot, { title: "Release the shop", owner: "Host-CRM", lane: "progress", action: "File the Approve and merge ask" });
  const r = await handToBackup(db, person, card.id);
  assert.equal(r.to, "Business-CRM");
  const after = await getCard(db, card.id);
  assert.equal(after.owner, "Business-CRM");
  assert.match(after.action, /^Handed over from Host-CRM by sam\. Read the whole card, then continue: File the Approve and merge ask/);
  await assert.rejects(() => handToBackup(db, bot, card.id), (e) => e.status === 403);
  const lone = await createCard(db, bot, { title: "Odd job", owner: "Business-Main", lane: "progress", action: "Do it", role: "Accounting" });
  await assert.rejects(() => handToBackup(db, person, lone.id), (e) => e.status === 409 && /no live session/.test(e.message));
});

test("the Worker runs the failover with the wake poll, the card page has the button, and the guide tells a session what to do with a handed card", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(src, /await failOver\(db, Date\.now\(\), wake\)\.catch\(/);
  assert.ok(src.includes("cards\\/([^/]+)\\/backup$"), "no backup route");
  const { BOARD_JS } = await import("../src/board.js");
  assert.match(BOARD_JS, /text: "Hand to a backup"/);
  assert.match(BOARD_JS, /"\/api\/cards\/" \+ encodeURIComponent\(c\.id\) \+ "\/backup"/);
  new Function(BOARD_JS);
  const { GUIDE } = await import("../src/guide.js");
  assert.match(GUIDE, /Handed over from/);
  assert.ok(updateCard);
});

test("a session that is only idle, with nothing waiting for it, keeps its cards: silence alone is not offline", async () => {
  // On 15 Nov failover took card 9 from Host-CRM, which was idle between nudges, not gone: a session checks in
  // only when the watcher has something for it, so 30 minutes of silence with nothing waiting means nothing to do.
  const { d, db } = fresh();
  const card = await createCard(db, bot, { title: "Card 9 built, on staging", owner: "Host-CRM", lane: "progress", action: "Waits for the bundle release" });
  quiet(d, card.id);
  assert.deepEqual(await failOver(db), []);
  assert.equal((await getCard(db, card.id)).owner, "Host-CRM");
  // A line for it that it has not answered for 30 minutes makes it count as offline.
  await addNote(db, person, card.id, "Ship it", { kind: "instruction" });
  quiet(d, card.id, 40);
  assert.equal((await failOver(db)).length, 1);
});

// P215 (cards 836246f0 and 612af451): a session that handed a card on is not handed it back by failover. The iOS
// cards went to Brain-Build, which has no Mac; it gave them back, and twenty minutes later failover gave them to it again.
test("failover never hands a card back to a session that already handed it on", async () => {
  const { d, db } = fresh();
  const card = await createCard(db, bot, { title: "TestFlight build", owner: "Business-CRM", lane: "progress", action: "Build it" });
  // Business-CRM cannot do it and gives it back to Host-CRM, which then goes quiet.
  const back = await updateCard(db, bot, card.id, card.version, { owner: "Host-CRM", action: "Host-CRM: build it on the Mac" });
  assert.deepEqual(await backupsFor(db, back), ["Business-Main"], "the coordinator, not the session that gave it back");
  await addNote(db, person, card.id, "Please build it tonight", { kind: "instruction" });
  quiet(d, card.id);
  const moved = await failOver(db);
  assert.deepEqual(moved.map((m) => m.to), ["Business-Main"]);
  // A handover the Brain made itself does not count as the session giving the card away.
  const other = await createCard(db, bot, { title: "Dial fix", owner: "Host-CRM", lane: "progress", action: "Fix it" });
  await addNote(db, person, other.id, "Please finish it", { kind: "instruction" });
  quiet(d, other.id);
  assert.deepEqual((await failOver(db)).map((m) => [m.card_id, m.to]), [[other.id, "Business-CRM"]]);
});

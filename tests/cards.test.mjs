// Cards: create, change with if_version, the append-only log, and the event
// record written before every change with the actor from the caller.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, updateCard, addNote, getCard, listCards, cleanFields } from "../src/cards.js";
import { database, d1, world, seedAgents } from "./helpers/d1.mjs";

const fresh = () => { const { d, env } = world(); return { d, db: tenantDb(env.DB, "northwind") }; };
const events = (d) => d.prepare("SELECT card_id, actor, kind, state, changes_json, why FROM events ORDER BY id").all().map((r) => ({ ...r }));

test("a new card starts in the inbox at version 1, and its creation is on record with who made it", async () => {
  const { d, db } = fresh();
  const c = await createCard(db, "claude", { title: "Rewire the board", area: "brain", links: [{ label: "PR", url: "https://github.com/x/y/pull/1" }] });
  assert.deepEqual([c.lane, c.version, c.updated_by, c.links[0].label], ["inbox", 1, "claude", "PR"]);
  assert.deepEqual(events(d).map((e) => [e.actor, e.kind, e.state]), [["claude", "create", "done"]]);
});

test("if_version: the right version changes the card and records before and after; a stale one is 409 with the current card", async () => {
  const { d, db } = fresh();
  const c = await createCard(db, "sam", { title: "One", owner: "codex", action: "Wire it" });
  const moved = await updateCard(db, "codex", c.id, 1, { lane: "progress", owner: "codex" });
  assert.deepEqual([moved.lane, moved.version, moved.updated_by], ["progress", 2, "codex"]);
  const done = events(d).find((e) => e.kind === "update");
  assert.deepEqual(JSON.parse(done.changes_json), { lane: ["inbox", "progress"] }, "an unchanged field was recorded as a change");

  await assert.rejects(updateCard(db, "grok", c.id, 1, { lane: "done" }), (e) => {
    assert.equal(e.status, 409);
    assert.equal(e.extra.current.version, 2, "the 409 does not carry the card as it is now");
    return true;
  });
  assert.equal((await getCard(db, c.id)).lane, "progress", "a stale write landed");
  assert.deepEqual(events(d).slice(-1).map((e) => [e.actor, e.state, e.why]), [["grok", "refused", "stale version"]]);
  await assert.rejects(updateCard(db, "grok", c.id, undefined, { lane: "done" }), (e) => e.status === 400);
});

test("the event is written before the change, so a write that never returns is already on record", async () => {
  const d = database();
  d.prepare("INSERT OR IGNORE INTO tenants (id, name) VALUES ('northwind', 'Northwind')").run();
  const real = d1(d);
  const card = await createCard(tenantDb(real, "northwind"), "sam", { title: "Hang" });
  const hanging = { ...real, prepare: (sql) => {
    const st = real.prepare(sql);
    if (!/^UPDATE cards/.test(sql)) return st;
    return { bind: () => ({ run: () => new Promise(() => {}) }) };
  } };
  updateCard(tenantDb(hanging, "northwind"), "codex", card.id, 1, { title: "Never" });
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(events(d).slice(-1).map((e) => [e.actor, e.kind, e.state]), [["codex", "update", "started"]]);
});

test("the log is append only and keeps who wrote each line", async () => {
  const { d, db } = fresh();
  const c = await createCard(db, "sam", { title: "Log" });
  await addNote(db, "claude", c.id, "Opened #1577.");
  await addNote(db, "sam", c.id, "Merged.");
  assert.deepEqual((await getCard(db, c.id)).log.map((l) => [l.actor, l.text]), [["claude", "Opened #1577."], ["sam", "Merged."]]);
  await assert.rejects(addNote(db, "claude", c.id, "   "), (e) => e.status === 400);
  assert.equal(d.prepare("SELECT COUNT(*) n FROM events WHERE kind = 'note' AND state = 'done'").get().n, 2);
});

test("fields are checked: no actor, version or tenant from a body; lanes, numbers and links are what they claim", () => {
  for (const bad of [{ actor: "mallory" }, { version: 9 }, { tenant_id: "acme" }, { updated_by: "x" }]) {
    assert.throws(() => cleanFields({ title: "x", ...bad }), (e) => e.status === 400, JSON.stringify(bad));
  }
  assert.throws(() => cleanFields({ lane: "doing" }), (e) => e.status === 400);
  for (const order of ["3", NaN, Infinity, null]) assert.throws(() => cleanFields({ order }), (e) => e.status === 400, String(order));
  assert.throws(() => cleanFields({ links: [{ label: "x", url: "javascript:alert(1)" }] }), (e) => e.status === 400);
  assert.throws(() => cleanFields({}, { creating: true }), (e) => e.status === 400);
  assert.deepEqual(cleanFields({ order: 0 }), { order: 0 }, "zero is a place, not an absence");
});

test("the list filters by lane, area, owner and words, and a % in the words is literal", async () => {
  const { db } = fresh();
  await createCard(db, "j", { title: "Fix 100% of bounces", area: "deliv", owner: "codex" });
  await createCard(db, "j", { title: "Fix the board", area: "brain", owner: "claude", lane: "progress", action: "Fix it" });
  await createCard(db, "j", { title: "Ship it", area: "brain", owner: "claude", lane: "done" });
  const titles = async (f) => (await listCards(db, f)).map((c) => c.title);
  assert.deepEqual(await titles({ area: "brain" }), ["Fix the board", "Ship it"], "lane order not kept");
  assert.deepEqual(await titles({ owner: "codex" }), ["Fix 100% of bounces"]);
  assert.deepEqual(await titles({ lane: "done" }), ["Ship it"]);
  assert.deepEqual(await titles({ q: "100%" }), ["Fix 100% of bounces"]);
  assert.deepEqual(await titles({ q: "%" }), ["Fix 100% of bounces"], "a bare % matched everything");
});

test("Done lists newest first by when each card got there, with who put it there, whatever its priority or later edits", async () => {
  const { d, db } = fresh();
  const a = await createCard(db, "sam", { title: "A", priority: "urgent" });
  const b = await createCard(db, "sam", { title: "B", priority: "low" });
  const c = await createCard(db, "sam", { title: "C" });
  const open = await createCard(db, "sam", { title: "Still open" });
  await updateCard(db, { name: "sam@northwindit.com", kind: "person" }, a.id, 1, { lane: "done" });
  await updateCard(db, { name: "sam@northwindit.com via Claude", kind: "assistant" }, b.id, 1, { lane: "done" });
  await updateCard(db, "codex", c.id, 1, { lane: "done" });
  // The moves land in the same second in a test, so give each its own time: A first, then C, then B.
  const at = { [a.id]: "2026-11-10 10:00:00", [c.id]: "2026-11-10 11:00:00", [b.id]: "2026-11-10 12:00:00" };
  for (const [id, t] of Object.entries(at)) d.prepare("UPDATE events SET at = ? WHERE card_id = ? AND kind = 'update'").run(t, id);
  // A is edited after it was closed; that must not lift it above cards closed later.
  await updateCard(db, "codex", a.id, 2, { summary: "Edited after it was closed" });
  const done = (await listCards(db, { lane: "done" }));
  assert.deepEqual(done.map((x) => x.title), ["B", "C", "A"], "Done is not newest first by when each card got there");
  assert.deepEqual(done.map((x) => [x.done_at, x.done_by]), [["2026-11-10 12:00:00", "sam@northwindit.com via Claude"], ["2026-11-10 11:00:00", "codex"], ["2026-11-10 10:00:00", "sam@northwindit.com"]]);
  const all = await listCards(db, {});
  assert.deepEqual(all.filter((x) => x.lane === "done").map((x) => x.title), ["B", "C", "A"], "the whole board's Done is in a different order");
  assert.equal("done_at" in all.find((x) => x.id === open.id), false, "a card not in Done carries a done time");
});

test("a next step that waits must say on what: a card in waiting, or an open ask, or the card is parked", async () => {
  const { d, db } = fresh();
  seedAgents(d, ["Codex", "Host-Web"]);
  const codex = { name: "sam via Codex", kind: "assistant" };
  const c = await createCard(db, codex, { title: "Turn on GA4 user-provided data", lane: "progress", owner: "Codex", action: "Check the evidence" });
  // The 13 Nov case: a wait on nothing tracked.
  await assert.rejects(updateCard(db, codex, c.id, 1, { action: "Wait for the approved web release and smoke check, then verify." }), (e) => e.status === 400 && /waits, but not on what/.test(e.message));
  await assert.rejects(updateCard(db, codex, c.id, 1, { action: "Blocked on the site release." }), (e) => e.status === 400);
  // Named in waiting: fine.
  const release = await createCard(db, codex, { title: "Release #29", lane: "queued", owner: "Host-Web" });
  const ok = await updateCard(db, codex, c.id, 1, { action: "Wait for the web release, then turn it on.", waiting: release.id });
  assert.equal(ok.waiting, release.id);
  // Parked with a reason: fine. A person is never refused, and a step that is not a wait is untouched.
  const p = await createCard(db, codex, { title: "Later", lane: "progress", owner: "Codex", action: "Draft" });
  await updateCard(db, codex, p.id, 1, { lane: "parked", action: "Wait for the new quarter.", waiting: "Budget resets 1 Dec", review_on: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10) });
  const q = await createCard(db, codex, { title: "Copy", lane: "progress", owner: "Codex", action: "Draft" });
  await updateCard(db, { name: "sam", kind: "person" }, q.id, 1, { action: "Wait for my call." });
  await updateCard(db, codex, q.id, 2, { action: "Write the three post drafts, then ask for approval." });
});

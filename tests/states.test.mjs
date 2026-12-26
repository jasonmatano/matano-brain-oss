// P10: lanes that say who has to act. What each lane asks of a card, priority
// and its order, the stalled flag, and that the rebuild of the cards table in
// migration 0007 loses nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { tenantDb } from "../src/db.js";
import { LANES, STALL_HOURS, createCard, updateCard, getCard, listCards, addNote, cleanFields } from "../src/cards.js";
import { importCards } from "../src/importer.js";
import { mcp } from "../src/mcp.js";
import { GUIDE } from "../src/guide.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const fresh = () => { const { d, env } = world(); seedAgents(d, ["Claude", "Codex"]); return { d, db: tenantDb(env.DB, "northwind") }; };
const refused = (re) => (e) => { assert.equal(e.status, 400); assert.match(e.message, re); return true; };
const hoursAgo = (h) => new Date(Date.now() - h * 3600000).toISOString().replace("T", " ").slice(0, 19);

test("Working needs an owner and a next step, on the way in and after", async () => {
  const { d, db } = fresh();
  const c = await createCard(db, "sam", { title: "Tag the landing page" });
  await assert.rejects(updateCard(db, "codex", c.id, 1, { lane: "progress" }), refused(/owner and a next step/));
  await assert.rejects(updateCard(db, "codex", c.id, 1, { lane: "progress", owner: "codex" }), refused(/owner and a next step/));
  await assert.rejects(createCard(db, "codex", { title: "Straight in", lane: "progress", action: "Go" }), refused(/owner and a next step/));
  assert.equal((await getCard(db, c.id)).version, 1, "a refused move changed the card");
  const held = await updateCard(db, "codex", c.id, 1, { lane: "progress", owner: "codex", action: "Add the tag on staging" });
  assert.equal(held.lane, "progress");
  await assert.rejects(updateCard(db, "codex", c.id, 2, { action: null }), refused(/owner and a next step/));
  await assert.rejects(updateCard(db, "codex", c.id, 2, { owner: "" }), refused(/owner and a next step/));
  // A card that was in Working before the rule, with neither, can still be written on and fixed.
  d.prepare("INSERT INTO cards (tenant_id, id, lane, title) VALUES ('northwind', 'old', 'progress', 'From before')").run();
  assert.equal((await updateCard(db, "sam", "old", 1, { detail: "Still editable." })).detail, "Still editable.");
});

test("two assistants cannot both claim a card", async () => {
  const { db } = fresh();
  const c = await createCard(db, "sam", { title: "One card", lane: "queued" });
  const claim = (who) => updateCard(db, { name: who, kind: "assistant" }, c.id, 1, { lane: "progress", owner: who, action: "Mine" });
  const got = await Promise.allSettled([claim("claude"), claim("codex")]);
  assert.deepEqual(got.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(got.find((r) => r.status === "rejected").reason.status, 409);
  const now = await getCard(db, c.id);
  assert.equal(now.owner, got.find((r) => r.status === "fulfilled").value.owner);
});

test("Parked says why, and gets a day to look again", async () => {
  const { db } = fresh();
  const c = await createCard(db, "sam", { title: "Studio plans" });
  await assert.rejects(updateCard(db, "sam", c.id, 1, { lane: "parked" }), refused(/says why/));
  const parked = await updateCard(db, "sam", c.id, 1, { lane: "parked", waiting: "After the first ten partners" });
  assert.match(parked.review_on, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(Date.parse(parked.review_on) > Date.now() + 25 * 86400000, "the review day is not about a month out");
  const dated = await createCard(db, "sam", { title: "Later", lane: "parked", waiting: "Budget", review_on: "2027-01-15" });
  assert.equal(dated.review_on, "2027-01-15", "a day that was given was replaced");
});

test("priority and days are checked, and the list runs urgent first inside a lane", async () => {
  const { db } = fresh();
  assert.throws(() => cleanFields({ priority: "asap" }), (e) => e.status === 400);
  assert.throws(() => cleanFields({ due: "tomorrow" }), (e) => e.status === 400);
  assert.throws(() => cleanFields({ due: "2026-13-40" }), (e) => e.status === 400);
  assert.deepEqual(cleanFields({ due: "", review_on: null }), { due: null, review_on: null });
  assert.equal((await createCard(db, "j", { title: "Plain" })).priority, "normal");
  await createCard(db, "j", { title: "Low", priority: "low" });
  await createCard(db, "j", { title: "Urgent", priority: "urgent", due: "2026-11-12" });
  await createCard(db, "j", { title: "High", priority: "high" });
  assert.deepEqual((await listCards(db, { lane: "inbox" })).map((c) => c.title), ["Urgent", "High", "Plain", "Low"]);
  assert.deepEqual((await listCards(db, { priority: "urgent" })).map((c) => [c.title, c.due]), [["Urgent", "2026-11-12"]]);
  await assert.rejects(listCards(db, { priority: "asap" }), (e) => e.status === 400);
});

test("a card in Working is stalled after a day of nothing written on it, and a log line wakes it", async () => {
  const { d, db } = fresh();
  const mk = (title, lane) => createCard(db, "j", { title, lane, owner: "claude", action: "Go" });
  const quiet = await mk("Quiet", "progress"), busy = await mk("Busy", "progress"), waiting = await mk("Waiting on a person", "needs");
  const old = hoursAgo(STALL_HOURS + 1);
  d.prepare("UPDATE cards SET updated_at = ?").run(old);
  assert.equal((await getCard(db, quiet.id)).stalled, true);
  assert.equal((await getCard(db, waiting.id)).stalled, false, "only Working stalls");
  d.prepare("UPDATE cards SET updated_at = ? WHERE id = ?").run(hoursAgo(STALL_HOURS - 1), busy.id);
  assert.equal((await getCard(db, busy.id)).stalled, false, "inside the day");
  assert.deepEqual((await listCards(db, { stalled: true })).map((c) => c.title), ["Quiet"]);
  await addNote(db, "claude", quiet.id, "Still on it: waiting for the build.");
  const woken = await getCard(db, quiet.id);
  assert.equal(woken.stalled, false, "a log line did not count as activity");
  assert.ok(woken.last_activity_at > old);
  assert.deepEqual(await listCards(db, { stalled: true }), []);
});

test("an import keeps the source board as it was, whatever its lanes ask", async () => {
  const { db } = fresh();
  const r = await importCards(db, "sam", { dry_run: false, cards: [{ id: "C-1", title: "No owner, in progress", lane: "progress" }, { id: "C-2", title: "Parked, no reason", lane: "parked" }] });
  assert.equal(r.created, 2);
  assert.equal((await getCard(db, "C-1")).lane, "progress");
});

test("migration 0007 rebuilds cards and keeps every row, column and index", () => {
  const dir = new URL("../migrations/", import.meta.url);
  const files = readdirSync(dir).filter((n) => n.endsWith(".sql")).sort();
  const at = files.indexOf("0007_states.sql");
  assert.ok(at > 0);
  const d = new DatabaseSync(":memory:");
  for (const f of files.slice(0, at)) d.exec(readFileSync(new URL(f, dir), "utf8"));
  d.exec("INSERT INTO tenants (id, name) VALUES ('northwind', 'Acme Group'), ('acme', 'Acme')");
  const ins = d.prepare("INSERT INTO cards (tenant_id, id, lane, ord, area, ref, owner, waiting, title, detail, action, summary, links_json, version, created_at, updated_at, updated_by, updated_by_kind) VALUES (?, ?, ?, 2.5, 'crm', '#12', 'codex', 'Sam', ?, 'd', 'a', 's', '[{\"label\":\"PR\",\"url\":\"https://x.test/1\"}]', 7, '2026-11-01 10:00:00', '2026-11-02 11:00:00', 'sam', 'person')");
  ["needs", "progress", "staging", "queued", "done"].forEach((lane, i) => { ins.run("northwind", `m${i}`, lane, `M ${lane}`); ins.run("acme", `m${i}`, lane, `A ${lane}`); });
  const before = d.prepare("SELECT * FROM cards ORDER BY tenant_id, id").all().map((r) => ({ ...r }));
  d.exec(readFileSync(new URL("0007_states.sql", dir), "utf8"));
  const after = d.prepare("SELECT * FROM cards ORDER BY tenant_id, id").all().map((r) => ({ ...r }));
  assert.equal(after.length, 10);
  assert.deepEqual(after.map(({ priority, due, review_on, ...old }) => old), before, "a row or a column changed in the rebuild");
  assert.deepEqual([...new Set(after.map((r) => [r.priority, r.due, r.review_on].join()))], ["normal,,"]);
  assert.ok(d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'cards_lane' AND tbl_name = 'cards'").get(), "the lane index was lost with the old table");
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'cards_0007'").get().n, 0);
  assert.throws(() => d.exec("INSERT INTO cards (tenant_id, id, lane, title) VALUES ('northwind', 'x', 'doing', 't')"), /CHECK/);
  // Pending and Backlog came later, with 0018 and 0019 (tests/pend.test.mjs, tests/park.test.mjs).
  for (const lane of LANES.filter((l) => l !== "pending" && l !== "backlog")) d.prepare("INSERT INTO cards (tenant_id, id, lane, title) VALUES ('northwind', ?, ?, 't')").run(`new-${lane}`, lane);
});

test("the guide reaches an assistant over MCP and names every lane", async () => {
  const { db } = fresh();
  const who = { tenant: "northwind", actor: "sam via Claude" };
  const out = await mcp(db, who, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "guide", arguments: {} } });
  assert.equal(out.result.content[0].text, GUIDE);
  for (const lane of LANES) assert.match(GUIDE, new RegExp(`\\| ${lane} \\|`), lane);
  const init = await mcp(db, who, { jsonrpc: "2.0", id: 2, method: "initialize", params: {} });
  assert.match(init.result.instructions, /Claim a card with update_card/);
  assert.doesNotMatch(GUIDE, new RegExp("[" + String.fromCharCode(0x2013, 0x2014) + "]"), "a dash in the guide");
});

test("a person filing the same title again within two minutes gets the card already filed, not a copy", async () => {
  const { d, db } = fresh();
  const person = { name: "sam@example.com", kind: "person" };
  const first = await createCard(db, person, { title: "Glass: remove the privacy banner", lane: "inbox" });
  const again = await createCard(db, person, { title: "Glass: remove the privacy banner", lane: "inbox" });
  assert.equal(again.id, first.id);
  assert.match(again.notice, /Already filed/);
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM cards").get().n, 1);
  // Another title, another person, or the same title later is a new card.
  assert.notEqual((await createCard(db, person, { title: "Glass: something else", lane: "inbox" })).id, first.id);
  assert.notEqual((await createCard(db, { name: "linda@example.com", kind: "person" }, { title: "Glass: remove the privacy banner", lane: "inbox" })).id, first.id);
  d.prepare("UPDATE cards SET created_at = datetime('now', '-3 minutes') WHERE id = ?").run(first.id);
  assert.notEqual((await createCard(db, person, { title: "Glass: remove the privacy banner", lane: "inbox" })).id, first.id);
});

// Parked is not a resting place, and ideas go to Backlog (card dc0f3ebb, item 3).
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { tenantDb } from "../src/db.js";
import { createCard, updateCard, listCards, LANES, PARK_DAYS } from "../src/cards.js";
import { GUIDE } from "../src/guide.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const fresh = () => { const { d, env } = world(); seedAgents(d, ["Builder"]); return { d, env, db: tenantDb(env.DB, "northwind") }; };
const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant", agent: "Builder" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
const dayOut = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const working = (db) => createCard(db, bot, { title: "Mail the letters", lane: "progress", owner: "Builder", action: "Mail them" });

test("migration 0019 rebuilds cards, keeps every row and column (Pending's too) and both indexes, and admits Backlog", () => {
  const dir = new URL("../migrations/", import.meta.url);
  const files = readdirSync(dir).filter((n) => n.endsWith(".sql")).sort();
  const at = files.indexOf("0019_backlog.sql");
  assert.ok(at > 0);
  const d = new DatabaseSync(":memory:");
  for (const f of files.slice(0, at)) d.exec(readFileSync(new URL(f, dir), "utf8"));
  d.exec("INSERT INTO tenants (id, name) VALUES ('northwind', 'Acme Group'), ('acme', 'Acme')");
  const ins = d.prepare("INSERT INTO cards (tenant_id, id, lane, ord, area, ref, owner, waiting, title, detail, action, summary, links_json, version, created_at, updated_at, updated_by, updated_by_kind, priority, due, review_on, project_id, role, pend_until, pend_from, pend_by)"
    + " VALUES (?, ?, ?, 2.5, 'crm', '#12', 'codex', 'Sam', ?, 'd', 'a', 's', '[]', 7, '2026-11-01 10:00:00', '2026-11-02 11:00:00', 'sam', 'person', 'high', '2026-12-01', '2026-12-02', 'p1', 'Engineer', ?, ?, ?)");
  LANES.filter((l) => l !== "backlog").forEach((lane, i) => {
    const pend = lane === "pending" ? ["2026-11-20 14:00:00", "progress", "sam"] : [null, null, null];
    ins.run("northwind", `m${i}`, lane, `M ${lane}`, ...pend); ins.run("acme", `m${i}`, lane, `A ${lane}`, ...pend);
  });
  const before = d.prepare("SELECT * FROM cards ORDER BY tenant_id, id").all().map((r) => ({ ...r }));
  d.exec(readFileSync(new URL("0019_backlog.sql", dir), "utf8"));
  assert.deepEqual(d.prepare("SELECT * FROM cards ORDER BY tenant_id, id").all().map((r) => ({ ...r })), before, "a row or a column changed in the rebuild");
  for (const ix of ["cards_lane", "cards_project"]) assert.ok(d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ? AND tbl_name = 'cards'").get(ix), `${ix} was lost`);
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'cards_0019'").get().n, 0);
  assert.throws(() => d.exec("INSERT INTO cards (tenant_id, id, lane, title) VALUES ('northwind', 'x', 'someday', 't')"), /CHECK/);
  for (const lane of LANES) d.prepare("INSERT INTO cards (tenant_id, id, lane, title) VALUES ('northwind', ?, ?, 't')").run(`new-${lane}`, lane);
});

test("an assistant parks only with a dated outside wait, for at most 3 days, and that day is the default", async () => {
  const { db } = fresh();
  const c = await working(db);
  for (const waiting of ["Waiting for the letters", "Sam to decide", "Google indexing, soon"]) {
    await assert.rejects(updateCard(db, bot, c.id, c.version, { lane: "parked", waiting }), is(400, /outside wait .* with a date/), waiting);
  }
  await assert.rejects(updateCard(db, bot, c.id, c.version, { lane: "parked", waiting: "Letters mailed 2026-11-19", review_on: dayOut(PARK_DAYS + 1) }), is(400, new RegExp(`review_on to ${dayOut(PARK_DAYS)} or sooner`)));
  const p = await updateCard(db, bot, c.id, c.version, { lane: "parked", waiting: "Letters mailed 19 Nov, arrive about Nov 21" });
  assert.equal(p.lane, "parked");
  assert.equal(p.review_on, dayOut(PARK_DAYS), "the default is not 3 days out");
  // While parked, it cannot be pushed further out or lose its date.
  await assert.rejects(updateCard(db, bot, c.id, p.version, { review_on: dayOut(10) }), is(400, /or sooner/));
  await assert.rejects(updateCard(db, bot, c.id, p.version, { waiting: "Still waiting" }), is(400, /with a date/));
  // Other fields change as before.
  const n = await updateCard(db, bot, c.id, p.version, { summary: "Mailed 40 letters", review_on: dayOut(1) });
  assert.equal(n.review_on, dayOut(1));
  // Creating straight into Parked follows the same rule.
  await assert.rejects(createCard(db, bot, { title: "x", lane: "parked", waiting: "Some day" }), is(400, /with a date/));
  assert.equal((await createCard(db, bot, { title: "y", lane: "parked", waiting: "DNS change made 11/19, propagating" })).review_on, dayOut(PARK_DAYS));
});

test("a person parks as before: any reason, and 30 days when no day is given", async () => {
  const { db } = fresh();
  const c = await working(db);
  const p = await updateCard(db, person, c.id, c.version, { lane: "parked", waiting: "Not this quarter" });
  assert.equal(p.review_on, dayOut(30));
  const far = await updateCard(db, person, c.id, p.version, { review_on: dayOut(90) });
  assert.equal(far.review_on, dayOut(90));
  // An assistant can still write the other fields of a card a person parked: the rule is on parking, not on the card.
  assert.equal((await updateCard(db, bot, c.id, far.version, { summary: "Notes so far", action: "Pick up in the new quarter" })).lane, "parked");
});

test("an idea goes to Backlog with no wait and no date, and is its own lane", async () => {
  const { db } = fresh();
  const c = await working(db);
  const b = await updateCard(db, bot, c.id, c.version, { lane: "backlog" });
  assert.equal(b.lane, "backlog");
  assert.equal(b.review_on, null);
  assert.equal((await createCard(db, bot, { title: "Android app", lane: "backlog" })).lane, "backlog");
  assert.deepEqual((await listCards(db, { lane: "parked" })).map((x) => x.id), []);
  assert.equal((await listCards(db, { lane: "backlog" })).length, 2);
  for (const lane of ["parked", "backlog"]) assert.match(GUIDE, new RegExp(`\\| ${lane} \\|`));
  assert.match(GUIDE, /review_on at most 3 days out/);
});

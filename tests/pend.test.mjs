// Pending (card dc0f3ebb): a person pends a card until a time, it comes back by itself, and agents cannot pend.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { mcp } from "../src/mcp.js";
import { createCard, getCard, updateCard, addNote, inbox, LANES } from "../src/cards.js";
import { askPerson, listAsks } from "../src/asks.js";
import { pendCard, bringBackNow, returnDue, listPending, cleanUntil, PEND_MAX_DAYS } from "../src/pend.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const fresh = () => { const { d, env } = world(); seedAgents(d, ["Builder"]); return { d, env, db: tenantDb(env.DB, "northwind") }; };
const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant", agent: "Builder" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();
const working = (db) => createCard(db, bot, { title: "Build the thing", lane: "progress", owner: "Builder", action: "Write the code" });
const action = { kind: "action", text: "Record the 30 second thank-you video for the form pages", then: "The web engineer adds it to the three thank-you pages.", how: "Record on your phone, landscape.\nUpload it to this card." };

test("migration 0018 rebuilds cards, keeps every row, column and index, and admits Pending", () => {
  const dir = new URL("../migrations/", import.meta.url);
  const files = readdirSync(dir).filter((n) => n.endsWith(".sql")).sort();
  const at = files.indexOf("0018_pending.sql");
  assert.ok(at > 0);
  const d = new DatabaseSync(":memory:");
  for (const f of files.slice(0, at)) d.exec(readFileSync(new URL(f, dir), "utf8"));
  d.exec("INSERT INTO tenants (id, name) VALUES ('northwind', 'Acme Group'), ('acme', 'Acme')");
  const ins = d.prepare("INSERT INTO cards (tenant_id, id, lane, ord, area, ref, owner, waiting, title, detail, action, summary, links_json, version, created_at, updated_at, updated_by, updated_by_kind, priority, due, review_on, project_id, role)"
    + " VALUES (?, ?, ?, 2.5, 'crm', '#12', 'codex', 'Sam', ?, 'd', 'a', 's', '[]', 7, '2026-11-01 10:00:00', '2026-11-02 11:00:00', 'sam', 'person', 'high', '2026-12-01', '2026-12-02', 'p1', 'Engineer')");
  LANES.filter((l) => l !== "pending" && l !== "backlog").forEach((lane, i) => { ins.run("northwind", `m${i}`, lane, `M ${lane}`); ins.run("acme", `m${i}`, lane, `A ${lane}`); });
  const before = d.prepare("SELECT * FROM cards ORDER BY tenant_id, id").all().map((r) => ({ ...r }));
  d.exec(readFileSync(new URL("0018_pending.sql", dir), "utf8"));
  const after = d.prepare("SELECT * FROM cards ORDER BY tenant_id, id").all().map((r) => ({ ...r }));
  assert.deepEqual(after.map(({ pend_until, pend_from, pend_by, ...old }) => old), before, "a row or a column changed in the rebuild");
  assert.deepEqual([...new Set(after.map((r) => [r.pend_until, r.pend_from, r.pend_by].join()))], [",,"]);
  for (const ix of ["cards_lane", "cards_project"]) assert.ok(d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ? AND tbl_name = 'cards'").get(ix), `${ix} was lost`);
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'cards_0018'").get().n, 0);
  assert.throws(() => d.exec("INSERT INTO cards (tenant_id, id, lane, title) VALUES ('northwind', 'x', 'backlog', 't')"), /CHECK/);
  d.exec("INSERT INTO cards (tenant_id, id, lane, title) VALUES ('northwind', 'p', 'pending', 't')");
});

test("until is a future time with its zone, at most a year out, and is stored as UTC", () => {
  const now = Date.parse("2026-11-19T12:00:00Z");
  assert.equal(cleanUntil("2026-11-19T14:00:00Z", now), "2026-11-19 14:00:00");
  assert.equal(cleanUntil("2026-11-19T18:00:00-05:00", now), "2026-11-19 23:00:00");
  for (const bad of ["2026-11-19 14:00", "2026-11-19T14:00:00", "tomorrow", 1763560800000, null]) assert.throws(() => cleanUntil(bad, now), is(400, /with its zone/), String(bad));
  assert.throws(() => cleanUntil("2026-11-19T11:59:00Z", now), is(400, /past/));
  assert.throws(() => cleanUntil(iso(now + (PEND_MAX_DAYS + 1) * 86400000), now), is(400, /days out/));
});

test("a person pends a card: it sits in Pending with its time and who pended it, and the log says so", async () => {
  const { db } = fresh();
  const c = await working(db);
  const until = iso(Date.now() + 2 * HOUR);
  const p = await pendCard(db, person, c.id, c.version, until);
  assert.equal(p.lane, "pending");
  assert.equal(p.pend_until, until.slice(0, 19).replace("T", " "));
  assert.equal(p.pend_from, "progress");
  assert.equal(p.pend_by, "sam");
  assert.match(p.log.at(-1).text, /^Pended until .* UTC by sam\. It comes back to Working by itself then\.$/);
  assert.equal(p.events[0].state, "done");
  // Pending again changes the time and keeps the lane it came from.
  const again = await pendCard(db, person, p.id, p.version, iso(Date.now() + 5 * HOUR));
  assert.equal(again.pend_from, "progress");
  assert.notEqual(again.pend_until, p.pend_until);
  // A stale version is refused, and Done has nothing to pend.
  await assert.rejects(pendCard(db, person, c.id, p.version, until), is(409));
  const d = await createCard(db, person, { title: "Finished", lane: "done" });
  await assert.rejects(pendCard(db, person, d.id, d.version, until), is(400, /done/));
  // Cards out of Pending do not carry the pend fields.
  assert.equal("pend_until" in (await getCard(db, d.id)), false);
});

test("agents cannot pend, cannot move a pending card out, and cannot ask on one; they can still write on it", async () => {
  const { db } = fresh();
  const c = await working(db);
  const until = iso(Date.now() + 2 * HOUR);
  await assert.rejects(pendCard(db, bot, c.id, c.version, until), is(403, /only a person/));
  await assert.rejects(updateCard(db, bot, c.id, c.version, { lane: "pending" }), is(403, /only through Pend/));
  await assert.rejects(createCard(db, bot, { title: "x", lane: "pending" }), is(400, /only through Pend/));
  // A person goes through Pend too, so every pending card has a time to come back.
  await assert.rejects(updateCard(db, person, c.id, c.version, { lane: "pending" }), is(400, /only through Pend/));
  await assert.rejects(createCard(db, person, { title: "x", lane: "pending" }), is(400, /only through Pend/));
  const p = await pendCard(db, person, c.id, c.version, until);
  for (const lane of ["progress", "queued", "done", "parked"]) await assert.rejects(updateCard(db, bot, c.id, p.version, { lane, waiting: "x" }), is(403, /pended this card until/), lane);
  await assert.rejects(askPerson(db, bot, c.id, [action]), is(409, /pended this card until/));
  const n = await updateCard(db, bot, c.id, p.version, { summary: "Half done" });
  assert.equal(n.lane, "pending");
  await addNote(db, bot, c.id, "Noted.");
  // Over MCP, update_card and create_card do not offer the lane at all.
  const tools = (await mcp(db, { tenant: "northwind", actor: "sam via Claude" }, { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })).result.tools;
  for (const name of ["update_card", "create_card"]) {
    const t = tools.find((x) => x.name === name), lane = t.inputSchema.properties.lane || t.inputSchema.properties.patch.properties.lane;
    assert.equal(lane.enum.includes("pending"), false, name);
  }
});

test("at its time a pending card comes back to the lane it left, with a line its owner hears, once", async () => {
  const { db } = fresh();
  const c = await working(db);
  const now = Date.now();
  const p = await pendCard(db, person, c.id, c.version, iso(now + 2 * HOUR));
  assert.deepEqual(await returnDue(db, now + HOUR), [], "back before its time");
  assert.equal((await getCard(db, c.id)).lane, "pending");
  assert.deepEqual(await returnDue(db, now + 2 * HOUR + 1000), [{ card_id: c.id, lane: "progress" }]);
  const back = await getCard(db, c.id);
  assert.equal(back.lane, "progress");
  assert.equal(back.pend_until, undefined);
  const line = back.log.at(-1);
  assert.equal(line.actor, "Brain");
  assert.equal(line.to, "Builder");
  assert.match(line.text, /^Back from Pending: sam pended it until .* UTC, and that time has come\. It is in Working again\. Carry on from its next step\.$/);
  assert.ok((await inbox(db, { agent: "Builder", since: "" })).some((i) => i.card_id === c.id && /Back from Pending/.test(i.text)), "the owner's inbox does not have it");
  assert.deepEqual(await returnDue(db, now + 3 * HOUR), [], "it came back twice");
  assert.equal((await db.all("SELECT * FROM cards WHERE tenant_id = ?1 AND pend_until IS NOT NULL")).length, 0);
  assert.ok(p.version < back.version);
});

test("an ask on a pending card leaves the queue, and comes back to Needs you with the card", async () => {
  const { db } = fresh();
  const c = await working(db);
  await askPerson(db, bot, c.id, [action]);
  const needs = await getCard(db, c.id);
  assert.equal(needs.lane, "needs");
  assert.equal((await listAsks(db)).length, 1);
  const now = Date.now();
  await pendCard(db, person, c.id, needs.version, iso(now + HOUR));
  assert.equal((await listAsks(db)).length, 0, "a pended card's ask is still in the queue");
  assert.deepEqual(await returnDue(db, now + HOUR + 1000), [{ card_id: c.id, lane: "needs" }]);
  assert.equal((await listAsks(db)).length, 1);
  assert.match((await getCard(db, c.id)).log.at(-1).text, /Its asks are back in the person's queue\.$/);
});

test("a lane that no longer fits is not forced: Needs you with no open ask goes to its owner, Working with no owner to Ready", async () => {
  const { d, db } = fresh();
  const c = await working(db);
  await askPerson(db, bot, c.id, [action]);
  const needs = await getCard(db, c.id);
  const now = Date.now();
  await pendCard(db, person, c.id, needs.version, iso(now + HOUR));
  d.prepare("UPDATE asks SET state = 'withdrawn' WHERE card_id = ?").run(c.id);
  assert.deepEqual(await returnDue(db, now + HOUR + 1000), [{ card_id: c.id, lane: "progress" }]);
  const loose = await createCard(db, person, { title: "Nobody on it", lane: "queued" });
  await pendCard(db, person, loose.id, loose.version, iso(now + HOUR));
  d.prepare("UPDATE cards SET pend_from = 'progress' WHERE id = ?").run(loose.id);
  assert.deepEqual(await returnDue(db, now + HOUR + 1000), [{ card_id: loose.id, lane: "queued" }]);
  // No owner registered: the line is on the card, addressed to nobody.
  assert.equal((await getCard(db, loose.id)).log.at(-1).to, undefined);
});

test("a person brings a card back early, by Bring back now or by moving it, and it no longer comes back by itself", async () => {
  const { db } = fresh();
  const c = await working(db);
  const now = Date.now();
  const p = await pendCard(db, person, c.id, c.version, iso(now + HOUR));
  await assert.rejects(bringBackNow(db, bot, c.id), is(403));
  const back = await bringBackNow(db, person, c.id);
  assert.equal(back.lane, "progress");
  assert.match(back.log.at(-1).text, /^Back from Pending: sam brought it back early \(it was pended until .* by sam\)/);
  await assert.rejects(bringBackNow(db, person, c.id), is(409, /not pending/));
  const p2 = await pendCard(db, person, c.id, back.version, iso(now + HOUR));
  const moved = await updateCard(db, person, c.id, p2.version, { lane: "queued" });
  assert.equal(moved.lane, "queued");
  assert.equal((await db.first("SELECT pend_until AS u, pend_from AS f, pend_by AS b FROM cards WHERE tenant_id = ?1 AND id = ?2", c.id)).u, null);
  assert.deepEqual(await returnDue(db, now + 2 * HOUR), []);
  assert.equal((await getCard(db, c.id)).lane, "queued");
  assert.ok(p.version);
});

test("two polls at once bring a card back once", async () => {
  const { db } = fresh();
  const c = await working(db);
  const now = Date.now();
  await pendCard(db, person, c.id, c.version, iso(now + HOUR));
  const [a, b] = await Promise.all([returnDue(db, now + 2 * HOUR), returnDue(db, now + 2 * HOUR)]);
  assert.equal(a.length + b.length, 1);
  assert.equal((await getCard(db, c.id)).log.filter((l) => l.text.startsWith("Back from Pending")).length, 1);
});

test("over HTTP: a person pends and brings back, the Pending list is soonest first, an assistant is refused, and the watcher's poll brings a due card back", async () => {
  const { d, env, db } = fresh();
  const call = (path, { method = "GET", body, role = "owner", actor = "sam@northwindit.com" } = {}) => respond(new Request(`https://brain.test${path}`, {
    method, headers: { "content-type": "application/json", "x-brain-tenant": "northwind", "x-brain-actor": actor, "x-brain-role": role }, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  const a = await working(db), b = await createCard(db, person, { title: "Second", lane: "queued" });
  const now = Date.now();
  let r = await call(`/api/cards/${a.id}/pend`, { method: "POST", body: { if_version: a.version, until: iso(now + 5 * HOUR) } });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).card.lane, "pending");
  r = await call(`/api/cards/${b.id}/pend`, { method: "POST", body: { if_version: b.version, until: iso(now + 2 * HOUR) } });
  assert.equal(r.status, 200);
  r = await call(`/api/cards/${b.id}/pend`, { method: "POST", role: "assistant", actor: "sam via Claude", body: { if_version: b.version + 1, until: iso(now + 2 * HOUR) } });
  assert.equal(r.status, 403);
  r = await call("/api/pending");
  assert.deepEqual((await r.json()).cards.map((c) => [c.id, c.pend_by]), [[b.id, "sam@northwindit.com"], [a.id, "sam@northwindit.com"]]);
  r = await call(`/api/cards/${b.id}/unpend`, { method: "POST", role: "assistant", actor: "sam via Claude", body: {} });
  assert.equal(r.status, 403);
  r = await call(`/api/cards/${b.id}/unpend`, { method: "POST", body: {} });
  assert.equal((await r.json()).card.lane, "queued");
  // The time passes; the next watcher poll brings it back.
  d.prepare("UPDATE cards SET pend_until = '2000-01-01 00:00:00' WHERE id = ?").run(a.id);
  r = await call("/api/wake?agents=Builder&instance=host:1", { role: "assistant", actor: "watcher" });
  assert.equal(r.status, 200);
  assert.equal((await getCard(db, a.id)).lane, "progress");
  assert.deepEqual(await listPending(db), []);
  r = await call("/pending");
  assert.equal(r.status, 200);
});

// The board's quick picks, run from the page's own code.
import { BOARD_JS, BOARD_HTML } from "../src/board.js";
const picker = () => {
  const from = BOARD_JS.indexOf("function zoneParts("), to = BOARD_JS.indexOf("const fmtWhen");
  assert.ok(from > 0 && to > from, "the quick pick code moved");
  const zone = BOARD_JS.slice(BOARD_JS.indexOf('let ZONE = "UTC"'), BOARD_JS.indexOf("function stamped("));
  return new Function(zone + BOARD_JS.slice(from, to) + "setZone('America/New_York'); return { setZone, zoneAt, pendPicks, pendSuggest };")();
};
const z = (t) => new Date(t).toISOString().slice(0, 16);

test("the quick picks are Eastern time, through daylight saving changes and month ends, and a time already gone is not offered", () => {
  const { setZone, zoneAt, pendPicks } = picker();
  assert.equal(z(zoneAt(2026, 11, 19, 18)), "2026-11-19T23:00");
  assert.equal(z(zoneAt(2026, 7, 1, 9)), "2026-07-01T13:00");
  assert.equal(z(zoneAt(2026, 11, 1, 9)), "2026-11-01T14:00", "the day clocks go back");
  assert.equal(z(zoneAt(2026, 3, 8, 9)), "2026-03-08T13:00", "the day clocks go forward");
  assert.equal(z(zoneAt(2026, 11, 31, 9)), "2026-12-01T14:00", "a day past the month's end");
  const at = (now) => Object.fromEntries(pendPicks(Date.parse(now)).map(([k, , t]) => [k, z(t)]));
  // Thursday 7 AM Eastern.
  assert.deepEqual(at("2026-11-19T12:00:00Z"), { "2h": "2026-11-19T14:00", evening: "2026-11-19T23:00", tomorrow: "2026-11-20T14:00", monday: "2026-11-23T14:00" });
  // Thursday 6:30 PM Eastern: this evening is gone.
  assert.deepEqual(Object.keys(at("2026-11-19T23:30:00Z")), ["2h", "tomorrow", "monday"]);
  // Thursday 9 PM Eastern is already Friday in UTC: tomorrow is still Friday.
  assert.equal(at("2026-11-20T02:00:00Z").tomorrow, "2026-11-20T14:00");
  // On a Monday, Monday means next week's.
  assert.equal(at("2026-11-23T12:00:00Z").monday, "2026-11-30T14:00");
  assert.equal(pendPicks(Date.parse("2026-11-19T12:00:00Z"))[1][1], "This evening, 6 PM ET");
  // A workspace somewhere else gets its own evening.
  setZone("Europe/London");
  assert.deepEqual(pendPicks(Date.parse("2026-07-01T12:00:00Z"))[1].slice(1).map((v) => (typeof v === "number" ? z(v) : v)), ["This evening, 6 PM GMT+1", "2026-07-01T17:00"]);
  setZone("America/New_York");
  // On a Sunday, Monday is tomorrow.
  assert.equal(at("2026-11-22T15:00:00Z").monday, "2026-11-23T14:00");
});

test("a comment that says pend offers the picker, with the time it names marked", () => {
  const { pendSuggest } = picker();
  assert.equal(pendSuggest("pend until tomorrow"), "tomorrow");
  assert.equal(pendSuggest("Pend this till Monday please"), "monday");
  assert.equal(pendSuggest("pend it, back tonight"), "evening");
  assert.equal(pendSuggest("pend for a couple of hours"), "2h");
  assert.equal(pendSuggest("Pend"), "");
  assert.equal(pendSuggest("spending is fine, go ahead"), null);
  assert.equal(pendSuggest("looks wrong, fix the copy"), null);
  // The picker is wired to every ask, and the Pending page is a view of the board.
  assert.match(BOARD_JS, /note\.addEventListener\("input", \(\) => \{ const k = pendSuggest\(note\.value\)/);
  assert.match(BOARD_JS, /pendBtn, drop\), pendAt,/);
  assert.match(BOARD_HTML, /<a (class="[a-z0-9 ]+" )?href="\/pending" data-v="pending">Snoozed/);
  assert.match(BOARD_JS, /if \(v === "pending"\) return drawPending\(\);/);
});

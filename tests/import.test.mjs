// The one-time import: checked whole before any write, dry run by default,
// safe to run twice, and owner only.
import test from "node:test";
import assert from "node:assert/strict";
import { respond } from "../src/index.js";
import { world } from "./helpers/d1.mjs";

const call = (env, body, { role = "owner", actor = "sam" } = {}) => respond(new Request("https://brain.test/api/import", {
  method: "POST", headers: { "content-type": "application/json", "x-brain-tenant": "northwind", "x-brain-actor": actor, "x-brain-role": role },
  body: JSON.stringify(body),
}), env);

const CARDS = [
  { id: "C-1", title: "Rewire the board", lane: "In progress", ref: "#1577", owner: "Host-CRM", updated: "2026-11-02T16:15:29Z",
    log: [{ at: "2026-11-01T14:05:00Z", actor: "Lead-Main", text: "Opened." }, { at: "2026-11-02T09:00:00Z", actor: "Sam", text: "Yes." }, { at: "", actor: "main", text: "No time kept." }] },
  { id: "C-2", title: "Gojiberry contacts", lane: "Needs Sam", waiting: "Sam" },
  { id: "C-3", title: "Done thing", lane: "done" },
];
const MAP = { "In progress": "progress", "Needs Sam": "needs" };

test("a dry run writes nothing and shows the lane mapping", async () => {
  const { d, env } = world();
  const r = await (await call(env, { cards: CARDS, lane_map: MAP })).json();
  assert.equal(r.dry_run, true);
  assert.equal(r.would_create, 3);
  assert.equal(r.log_lines, 3);
  assert.deepEqual(r.lanes, { "In progress -> progress": 1, "Needs Sam -> needs": 1, "done -> done": 1 });
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM cards").get().n, 0);
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM events").get().n, 0);
});

test("one bad card refuses the whole import and names every problem", async () => {
  const { d, env } = world();
  const bad = [...CARDS, { id: "C-4", title: "", lane: "done" }, { id: "C-5", title: "x", lane: "Somewhere" }, { id: "C-1", title: "dup", lane: "done" }, { id: "C-6", title: "x", lane: "done", log: [{ at: "not a date", text: "x" }] }, { id: "C-7", title: "x", lane: "done", updated: "soon" }];
  const r = await call(env, { cards: bad, lane_map: MAP, dry_run: false });
  assert.equal(r.status, 400);
  const { problems } = await r.json();
  assert.equal(problems.length, 5);
  assert.match(problems.join("\n"), /C-4.*title[\s\S]*Somewhere[\s\S]*appears twice[\s\S]*not a date[\s\S]*C-7.*updated is not a date/);
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM cards").get().n, 0);
});

test("the real run keeps ids and log times, marks imported authors, and a second run adds nothing", async () => {
  const { d, env } = world();
  const r = await (await call(env, { cards: CARDS, lane_map: MAP, dry_run: false })).json();
  assert.equal(r.created, 3);
  const card = d.prepare("SELECT lane, ref, owner, updated_by, updated_at FROM cards WHERE id = 'C-1'").get();
  assert.deepEqual({ ...card }, { lane: "progress", ref: "#1577", owner: "Host-CRM", updated_by: "sam", updated_at: "2026-11-02 16:15:29" });
  const log = d.prepare("SELECT at, actor, text FROM card_log WHERE card_id = 'C-1' ORDER BY id").all().map((l) => ({ ...l }));
  assert.deepEqual(log, [{ at: "2026-11-01 14:05:00", actor: "Lead-Main (imported)", text: "Opened." }, { at: "2026-11-02 09:00:00", actor: "Sam (imported)", text: "Yes." }, { at: "2026-11-02 16:15:29", actor: "main (imported)", text: "No time kept." }]);
  assert.deepEqual(d.prepare("SELECT DISTINCT kind, state FROM events WHERE kind = 'import'").all().map((e) => ({ ...e })), [{ kind: "import", state: "done" }]);
  const again = await (await call(env, { cards: CARDS, lane_map: MAP, dry_run: false })).json();
  assert.equal(again.created, 0);
  assert.deepEqual(again.skipped_existing, ["C-1", "C-2", "C-3"]);
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM card_log").get().n, 3);
});

test("only an owner imports", async () => {
  const { env } = world();
  assert.equal((await call(env, { cards: CARDS, lane_map: MAP }, { role: "member" })).status, 403);
});

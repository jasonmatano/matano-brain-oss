// A row the backup file cannot bring back: D1 refuses a statement over 100 KB (tried on Cloudflare, card 74b0438e).
import test from "node:test";
import assert from "node:assert/strict";
import { respond } from "../src/index.js";
import { changesJson } from "../src/cards.js";
import { world } from "./helpers/d1.mjs";

const D1_STATEMENT = 100000;
const insertSize = (row) => Buffer.byteLength(`INSERT INTO "events" VALUES(${Object.values(row).map((v) => (v === null ? "NULL" : `'${String(v).replace(/'/g, "''")}'`)).join(",")});`);

test("the longest change of a card, in any writing, fits in one statement of a backup file", async () => {
  const { d, env } = world(); d.prepare("INSERT INTO members (tenant_id, email, role) VALUES ('acme', 'sam@acme.test', 'owner')").run();
  const go = async (method, path, body) => { const r = await respond(new Request("http://brain.test" + path, { method, headers: { "x-brain-tenant": "acme", "x-brain-actor": "sam@acme.test", "content-type": "application/json" }, body: JSON.stringify(body) }), env); assert.ok(r.status < 300, String(r.status)); return r.json(); };
  const long = (ch, end) => end + ch.repeat(19998) + end;
  const made = await go("POST", "/api/cards", { title: "Long", lane: "queued", detail: long("a", "x") }), { id } = made.card || made;
  // One card, from each kind of text to the next: a row holds the old text and the new one.
  for (const ch of ["\n", "'", "\u5b57", "\u5b58", "\u0001"]) {
    const { version, lane } = d.prepare("SELECT version, lane FROM cards WHERE id = ?").get(id), to = lane === "queued" ? "backlog" : "queued";
    await go("PATCH", `/api/cards/${id}`, { if_version: version, patch: { detail: long(ch, "y"), lane: to } });
    const rows = d.prepare("SELECT * FROM events WHERE card_id = ? ORDER BY id").all(id);
    for (const r of rows) assert.ok(insertSize(r) < D1_STATEMENT, `${JSON.stringify(ch)}: ${insertSize(r)}`);
    assert.deepEqual(JSON.parse(rows.at(-1).changes_json).lane, [lane, to]);
    assert.equal(d.prepare("SELECT detail FROM cards WHERE id = ?").get(id).detail, long(ch, "y"), "the card itself is never cut");
  }
});

test("a change that fits is kept whole, and a cut one says so", () => {
  const whole = { detail: ["a".repeat(20000), "b".repeat(20000)] }; assert.deepEqual(JSON.parse(changesJson(whole)), whole); assert.equal(changesJson(undefined), "{}");
  const cut = JSON.parse(changesJson({ detail: ["\u5b57".repeat(20000), "x" + "\u{1F600}".repeat(20000)], lane: ["queued", "done"] }));
  assert.match(cut.detail[0], /^\u5b57{8000} \[cut here: 20000 characters/); assert.ok(cut.detail[1].isWellFormed()); assert.deepEqual(cut.lane, ["queued", "done"]);
});

// P112 (card 2c75be9e, Sam via Helper2 3 Dec): the Brain as a second brain, first slice. Daily notes, personal or
// business, by Eastern day and searchable; and ideas that go to a live reviewer agent for feedback.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { getCard, addNote } from "../src/cards.js";
import { writeNote, listNotes } from "../src/notes.js";
import { dayIn } from "../src/zone.js";
import { sendIdea, listIdeas } from "../src/ideas.js";
import { respond } from "../src/index.js";
import { BOARD_JS, BOARD_HTML } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant", agent: "Business-Main" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };

test("the Eastern day of a moment: late evening in New York is still that day", () => {
  assert.equal(dayIn("America/New_York", Date.UTC(2026, 11, 4, 3, 30)), "2026-12-03"); // 10:30 PM ET on 3 Dec
  assert.equal(dayIn("America/New_York", Date.UTC(2026, 11, 4, 5, 30)), "2026-12-04");
});

test("daily notes: personal or business, by day, newest day first, searchable, per workspace, and every write recorded", async () => {
  const { env } = world();
  const db = tenantDb(env.DB, "northwind"), other = tenantDb(env.DB, "acme");
  const a = await writeNote(db, person, { text: "Call Max about the Basic Care renewal", kind: "business" });
  assert.equal(a.kind, "business"); assert.match(a.day, /^\d{4}-\d{2}-\d{2}$/);
  await writeNote(db, person, { text: "Kid's soccer at 9 on Saturday", kind: "personal" });
  await writeNote(db, bot, { text: "Noted from the Dial review: Gmail switch pitch lands best", kind: "business", day: "2026-12-01" });
  const all = await listNotes(db);
  assert.equal(all.length, 3);
  assert.equal(all[all.length - 1].day, "2026-12-01", "newest day first");
  assert.deepEqual((await listNotes(db, { q: "soccer" })).map((n) => n.kind), ["personal"]);
  assert.equal((await listNotes(db, { kind: "business" })).length, 2);
  assert.equal((await listNotes(db, { day: "2026-12-01" })).length, 1);
  assert.deepEqual(await listNotes(other), [], "another workspace never sees them");
  await assert.rejects(() => writeNote(db, person, { text: "x", kind: "business" }), is(400, /short/));
  await assert.rejects(() => writeNote(db, person, { text: "A real note here", kind: "work" }), is(400, /personal or business/));
  const ev = await db.all("SELECT state FROM events WHERE tenant_id = ?1 AND subject LIKE 'note:%'");
  assert.equal(ev.length, 3); assert.ok(ev.every((e) => e.state === "done"));
});

test("an idea becomes a card for a live reviewer agent, which writes its feedback there, and the Ideas list shows it", async () => {
  const { d, env } = world(); seedAgents(d, ["Business-Main", "Host-CRM"]);
  d.prepare("UPDATE agents SET roles_json = '[\"Coordinator\",\"Reviewer\"]', last_seen_at = datetime('now', '-5 minutes') WHERE name = 'Business-Main'").run();
  const db = tenantDb(env.DB, "northwind");
  const idea = await sendIdea(db, person, { text: "Offer a flat-rate website care plan for restaurants that bundles menu updates" });
  const card = await getCard(db, idea.card_id);
  assert.equal(card.area, "Idea");
  assert.equal(card.owner, "Business-Main", "the live reviewer gets it");
  assert.equal(card.lane, "queued");
  assert.match(card.action, /worth it/i);
  let list = await listIdeas(db);
  assert.equal(list.length, 1); assert.equal(list[0].feedback, null);
  await addNote(db, bot, card.id, "Worth it: yes. Effort: small. Risk: menu churn. Next: price it at $49/mo and test with Harbor's.");
  list = await listIdeas(db);
  assert.match(list[0].feedback.text, /^Worth it: yes/);
  assert.equal(list[0].feedback.by, "Business-Main");
  await assert.rejects(() => sendIdea(db, person, { text: "hm" }), is(400, /short/));
});

test("the Worker, the MCP tools and the board carry notes and ideas", async () => {
  const { env } = world();
  const h = { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com", "content-type": "application/json" };
  const post = await respond(new Request("https://brain.test/api/notes", { method: "POST", headers: h, body: JSON.stringify({ text: "Renew the domain for northwinddigital", kind: "business" }) }), env);
  assert.equal(post.status, 201);
  const got = await (await respond(new Request("https://brain.test/api/notes?q=domain", { headers: h }), env)).json();
  assert.equal(got.notes.length, 1);
  for (const p of ["/notes", "/ideas"]) assert.equal((await respond(new Request("https://brain.test" + p, { headers: { ...h, accept: "text/html" } }), env)).status, 200, p);
  const fs = await import("node:fs");
  const mcp = fs.readFileSync(new URL("../src/mcp.js", import.meta.url), "utf8");
  assert.match(mcp, /name: "write_note"/); assert.match(mcp, /name: "search_notes"/); assert.match(mcp, /name: "list_ideas"/);
  new Function(BOARD_JS);
  assert.match(BOARD_JS, /async function drawNotes\(/);
  assert.match(BOARD_JS, /async function drawIdeas\(/);
});

test("the mind map is a page: the Brain in the middle, branches by area, ideas and notes, and an outline", async () => {
  const { env } = world();
  const r = await respond(new Request("https://brain.test/map", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com", accept: "text/html" } }), env);
  assert.equal(r.status, 200);
  assert.match(BOARD_HTML, /href="\/map" data-v="map">Map<\/a>/);
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("async function drawMap("), BOARD_JS.indexOf("// Search on My queue"));
  assert.match(fn, /"Business notes" : "Personal notes"/);
  assert.match(fn, /branches\.unshift\(\["Ideas"/);
  assert.match(fn, /class: "mm-center"/);
  assert.match(fn, /listSearch\("li\.mmitem", "items"\)/);
});

test("the queue and the hub have a quick capture box: a business or personal note, or an idea for feedback", () => {
  // Since P153 one box (captureBox) also files a problem; the kind is picked in one line.
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function captureBox("), BOARD_JS.indexOf("function hubBar("));
  assert.ok(fn.length > 50, "captureBox is missing");
  assert.match(fn, /api\("\/api\/notes", \{ method: "POST", body: \{ text: words, kind: k \} \}\)/);
  assert.match(fn, /api\("\/api\/ideas", \{ method: "POST", body: \{ text: words \|\| "See the picture\." \} \}\)/);
  assert.match(fn, /"Business note"/); assert.match(fn, /"Personal note"/); assert.match(fn, /\["idea", "Idea"/);
  // What is typed survives the queue redrawing itself every 30 seconds.
  assert.match(fn, /capDraft/);
  const q = BOARD_JS.slice(BOARD_JS.indexOf("async function drawQueue("), BOARD_JS.indexOf("const KIND ="));
  // Since P166 the capture box comes first on My queue, and the Hub bar moves to the end.
  assert.match(q, /page\.append\(quickCapture\(\), statusPills\(counts\)\)/);
});

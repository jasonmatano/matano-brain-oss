// P159, slice 1 of the second brain (card 87536362, Sam approved 4 Dec 2026: "Approve, start now"; tickets stay
// alongside Syncro). Work is a card with a type; reference is the Library (the knowledge table, grown); one search
// reads knowledge, notes and cards; and closing a Problem asks "What fixed it?", which files a fix nobody retypes.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { createCard, getCard, listCards } from "../src/cards.js";
import { remember, recall, KINDS } from "../src/knowledge.js";
import { writeNote } from "../src/notes.js";
import { sendIdea } from "../src/ideas.js";
import { searchLibrary, recordFix } from "../src/library.js";
import { BOARD_JS, BOARD_HTML } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

const fresh = () => {
  const { d, env } = world();
  d.prepare("INSERT INTO clients (tenant_id, key, name) VALUES ('northwind', 'plaincookies.com', 'Plain Cookies')").run();
  return { d, env, db: tenantDb(env.DB, "northwind"), other: tenantDb(env.DB, "acme") };
};
const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("function " + name + "(")); return s.slice(0, s.indexOf("\n}\n") + 2); };

test("a card has a type: problem, feature, todo, ticket or idea, and nothing else", async () => {
  const { db } = fresh();
  const c = await createCard(db, person, { title: "Call the printer about the mailers", type: "todo", lane: "needs" });
  assert.equal(c.type, "todo");
  assert.equal((await getCard(db, c.id)).type, "todo");
  await assert.rejects(createCard(db, person, { title: "x", type: "chore" }), is(400, /type is one of problem, feature, todo, ticket, idea/));
  const plain = await createCard(db, person, { title: "No type given" });
  assert.equal(plain.type, null);
  assert.deepEqual((await listCards(db, { type: "todo" })).map((x) => x.id), [c.id]);
});

test("an idea sent from the Ideas page is a card of type idea", async () => {
  const { db } = fresh();
  const { card_id } = await sendIdea(db, person, { text: "A client portal page for restaurants with their menu" });
  assert.equal((await getCard(db, card_id)).type, "idea");
});

test("the Library kinds: fix, sop, runbook, lesson and reference join the five there were", () => {
  assert.deepEqual(KINDS, ["preference", "decision", "answer", "rule", "fact", "fix", "sop", "runbook", "lesson", "reference"]);
});

test("a fix says what it is about, and is found by its symptom, its product and its client", async () => {
  const { db, other } = fresh();
  const e = await remember(db, bot, { kind: "fix", title: "Outlook keeps asking for the password", symptom: "password prompt loops in Outlook", product: "Microsoft 365", client: "plaincookies.com", text: "Cleared the cached credentials in Credential Manager and turned on modern auth." });
  assert.equal(e.kind, "fix");
  assert.equal(e.title, "Outlook keeps asking for the password");
  assert.equal(e.client, "plaincookies.com");
  assert.equal(e.product, "Microsoft 365");
  assert.equal((await recall(db, { q: "password loops" })).length, 1, "symptom words are searched");
  assert.equal((await recall(db, { q: "Microsoft" })).length, 1, "the product is searched");
  assert.equal((await recall(db, { client: "plaincookies.com" })).length, 1);
  assert.equal((await recall(db, { client: "other.com" })).length, 0);
  assert.equal((await recall(other, { q: "password" })).length, 0, "another workspace sees none of it");
  await assert.rejects(remember(db, bot, { kind: "fix", text: "Restarted the router and it came back.", client: "nobody.com" }), is(400, /not an enrolled client/));
});

test("one Library search reads knowledge, notes and cards, each in its own list", async () => {
  const { db } = fresh();
  await remember(db, bot, { kind: "fix", title: "Printer offline", text: "The Brother printer dropped off Wi-Fi; set a DHCP reservation for it." });
  await writeNote(db, person, { text: "Ask Robin whether the Brother printer at the salon still drops off.", kind: "business" });
  const card = await createCard(db, person, { title: "Problem: Brother printer offline at the salon", type: "problem" });
  await createCard(db, person, { title: "Unrelated card" });
  const r = await searchLibrary(db, { q: "brother printer" });
  assert.equal(r.knowledge.length, 1);
  assert.equal(r.notes.length, 1);
  assert.deepEqual(r.cards.map((c) => c.id), [card.id]);
  assert.equal(r.cards[0].type, "problem");
  const only = await searchLibrary(db, { q: "brother printer", in: "notes" });
  assert.equal(only.notes.length, 1);
  assert.equal(only.knowledge.length + only.cards.length, 0);
});

test("with nothing typed, the Library opens on the newest fixes and knowledge, not the board", async () => {
  const { db } = fresh();
  await remember(db, bot, { kind: "fix", text: "Reset the DNS cache and the site loaded again." });
  await createCard(db, person, { title: "A card" });
  const r = await searchLibrary(db, {});
  assert.equal(r.knowledge.length, 1);
  assert.equal(r.cards.length, 0);
});

test("What fixed it? files a fix from the card: its title, its client, a link back, and a line in its log", async () => {
  const { db } = fresh();
  const card = await createCard(db, person, { title: "Problem: Plain Cookies email lands in spam", type: "problem", client: "plaincookies.com" });
  const { entry } = await recordFix(db, person, card.id, { text: "Their DMARC record was missing; added p=none and DKIM for Microsoft 365." });
  assert.equal(entry.kind, "fix");
  assert.equal(entry.title, "Plain Cookies email lands in spam", "the Problem: prefix is dropped");
  assert.equal(entry.symptom, "Plain Cookies email lands in spam");
  assert.equal(entry.client, "plaincookies.com");
  assert.equal(entry.source_card_id, card.id);
  const log = (await getCard(db, card.id)).log;
  assert.match(log[log.length - 1].text, /^What fixed it: Their DMARC record was missing/);
  await assert.rejects(recordFix(db, person, card.id, { text: "  " }), is(400, /say what fixed it/));
  await assert.rejects(recordFix(db, person, "nope", { text: "Something that fixed it." }), is(404));
});

test("over HTTP: the Library search, What fixed it, and the Library page have their own addresses", async () => {
  const { env, db } = fresh();
  const call = (path, { method = "GET", body, role = "owner" } = {}) => respond(new Request(`https://brain.test${path}`, {
    method, headers: { "content-type": "application/json", "x-brain-tenant": "northwind", "x-brain-actor": "sam", "x-brain-role": role },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env);
  const card = await createCard(db, person, { title: "Problem: VPN drops every hour", type: "problem" });
  const f = await call(`/api/cards/${card.id}/fix`, { method: "POST", body: { text: "Turned off the idle timeout on the firewall." } });
  assert.equal(f.status, 201);
  const lib = await (await call("/api/library?q=vpn", { role: "member" })).json();
  assert.equal(lib.knowledge.length, 1);
  assert.equal(lib.cards.length, 1);
  assert.match(await (await call("/library")).text(), /<script src="\/board\.js"><\/script>/);
});

test("MCP: remember takes a fix with its title, client, product and symptom; recall filters by client", async () => {
  const src = (await import("node:fs")).readFileSync(new URL("../src/mcp.js", import.meta.url), "utf8");
  assert.match(src, /name: "remember"[\s\S]*?symptom: \{ type: "string"/);
  assert.match(src, /name: "recall"[\s\S]*?client: \{ type: "string"/);
});

test("capture: To do and Feature request sit beside Problem and Idea, with Problem still first", () => {
  const cap = fn("captureBox");
  const kinds = [...cap.matchAll(/\["(\w+)", "([^"]+)", "[^"]*"\]/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(kinds.map((k) => k[0]), ["auto", "issue", "todo", "idea", "feature", "problem", "ticket", "business", "personal", "sop", "runbook"]);
  assert.equal(kinds[2][1], "To do");
  assert.equal(kinds[4][1], "Feature request");
});

test("capture files each kind as a card of its type", () => {
  const cap = fn("captureBox");
  assert.match(cap, /title: "Problem: " \+ first[^}]*type: "problem"/);
  assert.match(cap, /title: "Board problem: " \+ first[^}]*type: "problem"/);
  assert.match(cap, /type: "todo"/);
  assert.match(cap, /title: "Feature: " \+ first, type: "feature", lane: "backlog"/);
});

test("a To do with nobody named is yours, in Needs you; one with a name waits in Ready for them", () => {
  const cap = fn("captureBox");
  assert.match(cap, /if \(k === "todo"\) \{[\s\S]*?lane: who \? "queued" : "needs"/);
  assert.match(cap, /toRow\.hidden = !isProblem\(kind\) && kind !== "todo"/);
  assert.match(cap, /kind === "todo" \? "Yours, in Needs you"/);
});

test("moving a Problem or Ticket to Done asks What fixed it?, and skipping files nothing", () => {
  const ask = fn("askWhatFixed");
  assert.match(ask, /What fixed it\?/);
  assert.match(ask, /\/fix"/);
  assert.match(ask, /Skip/);
  assert.match(BOARD_JS, /const fixable = \(c\) => c\.type === "problem" \|\| c\.type === "ticket"/);
  assert.match(fn("applyPatch"), /patch\.lane === "done" && before !== "done" && fixable\(r\.card\)\) askWhatFixed\(r\.card\)/);
});

test("the Library page is in the menu and searches as you type", () => {
  assert.match(BOARD_HTML, /<a (class="[a-z0-9 ]+" )?href="\/library" data-v="library">Library<\/a>/);
  const page = fn("drawLibrary");
  assert.match(page, /\/api\/library\?/);
  assert.match(page, /placeholder: "Search fixes, knowledge, notes and cards"/);
});

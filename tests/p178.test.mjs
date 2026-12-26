// P178, slice 3 of the second brain (card 87536362, plan in log 17311): client troubleshooting and tickets.
// The Library's Clients tab lists each enrolled client with how many fixes and tickets it has. Pick one and it shows
// that client's fixes (what fixed what, found by symptom) and its Problem and Ticket cards. A symptom typed with no
// client searches the fixes of every client. A Ticket is captured with its client and its Syncro link; Syncro stays
// the ticket and billing record, the card links to it.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { createCard } from "../src/cards.js";
import { remember } from "../src/knowledge.js";
import { searchLibrary } from "../src/library.js";
import { BOARD_JS } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("function " + name + "(")); return s.slice(0, s.indexOf("\n}\n") + 2); };
const fresh = async () => {
  const { d, env } = world();
  d.prepare("INSERT INTO clients (tenant_id, key, name) VALUES ('northwind', 'plaincookies.com', 'Plain Cookies'), ('northwind', 'glass.com', 'Glass Salon'), ('northwind', 'quiet.com', 'Quiet Co')").run();
  const db = tenantDb(env.DB, "northwind");
  await remember(db, person, { kind: "fix", title: "Outlook asks for the password", symptom: "password prompt loops in Outlook", client: "plaincookies.com", text: "Cleared cached credentials." });
  await remember(db, person, { kind: "fix", title: "Printer offline", symptom: "Brother printer shows offline", client: "glass.com", text: "Gave it a fixed IP." });
  await remember(db, person, { kind: "fix", title: "VPN drops", symptom: "VPN drops every hour", text: "No client: turned off the idle timeout." });
  await createCard(db, person, { title: "Ticket: Outlook again", type: "ticket", client: "plaincookies.com", lane: "queued" });
  await createCard(db, person, { title: "Problem: Wi-Fi slow", type: "problem", client: "plaincookies.com", lane: "done", summary: "Moved the router." });
  await createCard(db, person, { title: "A to do for Plain", type: "todo", client: "plaincookies.com", lane: "needs" });
  return { d, env, db };
};

test("the Clients tab lists every enrolled client with its fixes and tickets counted, busiest first", async () => {
  const { db } = await fresh();
  const r = await searchLibrary(db, { in: "clients" });
  assert.deepEqual(r.clients.map((c) => [c.key, c.name, c.fixes, c.cards]), [["plaincookies.com", "Plain Cookies", 1, 2], ["glass.com", "Glass Salon", 1, 0], ["quiet.com", "Quiet Co", 0, 0]]);
  assert.deepEqual(r.knowledge, []);
});

test("one client: its fixes and its Problem and Ticket cards, open or done, and a symptom narrows the fixes", async () => {
  const { db } = await fresh();
  const r = await searchLibrary(db, { in: "clients", client: "plaincookies.com" });
  assert.deepEqual(r.knowledge.map((k) => k.title), ["Outlook asks for the password"]);
  assert.deepEqual(r.cards.map((c) => c.title).sort(), ["Problem: Wi-Fi slow", "Ticket: Outlook again"], "a to do is not troubleshooting");
  assert.deepEqual((await searchLibrary(db, { in: "clients", client: "plaincookies.com", q: "printer" })).knowledge, []);
  await assert.rejects(searchLibrary(db, { in: "clients", client: "nobody.com" }), is(404, /nobody\.com/));
});

test("a symptom with no client searches the fixes of every client, not the ones without a client", async () => {
  const { db } = await fresh();
  const r = await searchLibrary(db, { in: "clients", q: "printer offline" });
  assert.deepEqual(r.knowledge.map((k) => [k.title, k.client]), [["Printer offline", "glass.com"]]);
  assert.deepEqual((await searchLibrary(db, { in: "clients", q: "vpn" })).knowledge, []);
});

test("over HTTP: the Clients tab", async () => {
  const { env } = await fresh();
  const r = await respond(new Request("https://brain.test/api/library?in=clients&client=glass.com", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam", "x-brain-role": "owner" } }), env);
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).knowledge.map((k) => k.title), ["Printer offline"]);
});

test("the Library page has a Clients tab, and the capture box a Ticket kind with a client and a Syncro link", () => {
  assert.match(BOARD_JS, /\["clients", "Clients"\]/);
  assert.match(fn("drawLibrary"), /in=clients|"clients"/);
  const cap = fn("captureBox");
  const kinds = [...cap.matchAll(/\["(\w+)", "([^"]+)", "[^"]*"\]/g)].map((m) => m[1]);
  assert.ok(kinds.includes("ticket"), "no Ticket kind");
  assert.match(cap, /type: "ticket"/);
  assert.match(cap, /label: me && me\.tickets \? inSystem : "Ticket"/);
  assert.doesNotMatch(cap.replace(/\/\/.*$/gm, ""), /Syncro/, "the capture box names a ticket system this install may not have");
});

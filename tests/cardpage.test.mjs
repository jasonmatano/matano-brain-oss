// The card page and what it needs from the server: its own address, who made
// each change (a person or an assistant), and instructions that reach the
// assistants' inbox until one of them writes on the card.
import test from "node:test";
import assert from "node:assert/strict";

import { respond } from "../src/index.js";
import { dbFor } from "../src/db.js";
import { createToken } from "../src/tokens.js";
import { world, seedAgents } from "./helpers/d1.mjs";

function setup() {
  const { d, env } = world();
  d.prepare("INSERT INTO members (tenant_id, email, role) VALUES ('northwind', 'sam+claude@northwindit.com', 'assistant')").run();
  seedAgents(d, ["Claude"]);
  const call = (path, { method = "GET", body, role = "owner", actor = "sam+owner@northwindit.com", token } = {}) => respond(new Request(`https://brain.test${path}`, {
    method,
    headers: token
      ? { "content-type": "application/json", authorization: `Bearer ${token}` }
      : { "content-type": "application/json", "x-brain-tenant": "northwind", "x-brain-actor": actor, "x-brain-role": role },
    body: body !== undefined && method !== "GET" ? JSON.stringify(body) : undefined,
  }), token ? { ...env, DEV_AUTH: undefined } : env); // a token call is a real one: no development headers
  return { d, env, call };
}
async function assistantToken(env) {
  return (await createToken(dbFor(env, "northwind"), "sam+owner@northwindit.com", { email: "sam+claude@northwindit.com" })).token;
}
const rpc = (w, token, name, args = {}) => w.call("/mcp", { method: "POST", token, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } });
const text = async (r) => (await r.json()).result.content[0].text;

test("a card has its own address, served as the board page", async () => {
  const { call } = setup();
  const r = await call("/cards/abc-123");
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /text\/html/);
  assert.match(r.headers.get("content-security-policy"), /script-src 'self'/);
  assert.equal((await call("/cards/a/b")).status, 404);
});

test("every change says whether a person or an assistant made it", async () => {
  const w = setup();
  const card = (await (await w.call("/api/cards", { method: "POST", body: { title: "T" } })).json()).card;
  assert.equal(card.updated_by_kind, "person");
  const token = await assistantToken(w.env);
  const viaToken = await (await w.call(`/api/cards/${card.id}`, { method: "PATCH", token, body: { if_version: 1, patch: { owner: "Claude" } } })).json();
  assert.equal(viaToken.card.updated_by, "sam+claude@northwindit.com");
  assert.equal(viaToken.card.updated_by_kind, "assistant");
  const viaMcp = JSON.parse(await text(await rpc(w, token, "update_card", { id: card.id, if_version: 2, patch: { lane: "progress", action: "Start" } })));
  assert.equal(viaMcp.updated_by_kind, "assistant");
  await w.call(`/api/cards/${card.id}/log`, { method: "POST", body: { text: "By hand." } });
  await rpc(w, token, "add_log", { id: card.id, text: "By an assistant." });
  const full = (await (await w.call(`/api/cards/${card.id}`)).json()).card;
  assert.deepEqual(full.log.map((l) => [l.text, l.actor_kind, l.kind]), [["By hand.", "person", "note"], ["By an assistant.", "assistant", "note"]]);
  assert.deepEqual(w.d.prepare("SELECT DISTINCT actor_kind FROM events ORDER BY 1").all().map((r) => r.actor_kind), ["assistant", "person"]);
});

test("a person's instruction sits in the assistants' inbox until an assistant writes on the card", async () => {
  const w = setup();
  const card = (await (await w.call("/api/cards", { method: "POST", body: { title: "Fix the form" } })).json()).card;
  const token = await assistantToken(w.env);
  assert.deepEqual(JSON.parse(await text(await rpc(w, token, "inbox"))), []);
  assert.equal((await w.call(`/api/cards/${card.id}/log`, { method: "POST", body: { text: "Please fix the thanks page.", kind: "instruction" } })).status, 201);
  let inbox = JSON.parse(await text(await rpc(w, token, "inbox")));
  assert.deepEqual(inbox.map((i) => [i.card_id, i.text, i.from]), [[card.id, "Please fix the thanks page.", "sam+owner@northwindit.com"]]);
  // A person's note is not an answer.
  await w.call(`/api/cards/${card.id}/log`, { method: "POST", body: { text: "Also the logo." } });
  assert.equal(JSON.parse(await text(await rpc(w, token, "inbox"))).length, 1);
  await rpc(w, token, "add_log", { id: card.id, text: "Fixed; PR 12." });
  assert.deepEqual(JSON.parse(await text(await rpc(w, token, "inbox"))), []);
  // A new instruction after the answer is in the inbox again.
  await w.call(`/api/cards/${card.id}/log`, { method: "POST", body: { text: "And the footer.", kind: "instruction" } });
  inbox = JSON.parse(await text(await rpc(w, token, "inbox")));
  assert.deepEqual(inbox.map((i) => i.text), ["And the footer."]);
});

test("only a person instructs, and a log line is a note or an instruction", async () => {
  const w = setup();
  const card = (await (await w.call("/api/cards", { method: "POST", body: { title: "T" } })).json()).card;
  const token = await assistantToken(w.env);
  assert.equal((await w.call(`/api/cards/${card.id}/log`, { method: "POST", token, body: { text: "Do it", kind: "instruction" } })).status, 403);
  assert.equal((await w.call(`/api/cards/${card.id}/log`, { method: "POST", body: { text: "x", kind: "shout" } })).status, 400);
  assert.equal(w.d.prepare("SELECT COUNT(*) AS n FROM card_log").get().n, 0);
});

test("the workspace is named by its own row", async () => {
  const w = setup();
  assert.equal((await (await w.call("/api/me")).json()).tenant_name, "Acme Group");
});

test("a card is found by the start of its id, as people and assistants quote it, and a start that fits two cards is refused", async () => {
  const { getCard, addNote } = await import("../src/cards.js");
  const { tenantDb } = await import("../src/db.js");
  const { world } = await import("./helpers/d1.mjs");
  const { env, d } = world();
  const db = tenantDb(env.DB, "northwind");
  const who = { name: "sam", kind: "person" };
  d.prepare("INSERT INTO cards (tenant_id, id, lane, title, updated_by) VALUES ('northwind', 'd8aa8ce8-1111-4000-8000-000000000001', 'inbox', 'One', 'sam'), ('northwind', 'abc12345-0000-4000-8000-000000000001', 'inbox', 'Two', 'sam'), ('northwind', 'abc12345-0000-4000-8000-000000000002', 'inbox', 'Three', 'sam'), ('acme', 'feedbeef-0000-4000-8000-000000000001', 'inbox', 'Other tenant', 'x')").run();
  assert.equal((await getCard(db, "d8aa8ce8")).title, "One");
  assert.equal((await getCard(db, "D8AA8CE8")).title, "One");
  assert.equal((await addNote(db, who, "d8aa8ce8", "found by its start")).card_id, "d8aa8ce8-1111-4000-8000-000000000001");
  await assert.rejects(getCard(db, "abc12345"), (e) => e.status === 409 && /Use the full id/.test(e.message));
  await assert.rejects(getCard(db, "feedbeef"), (e) => e.status === 404, "another workspace's card is found by its start");
  await assert.rejects(getCard(db, "d8a"), (e) => e.status === 404, "three characters is a guess, not an id");
});

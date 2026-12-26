// P192 (card 60a02bb1): Outlook mail (.eml, .msg) and Markdown (.md) go on a card, and a note past
// 4000 characters is kept whole as an .md file with a short line pointing to it, from the board and over MCP.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { createCard, getCard } from "../src/cards.js";
import { TYPES, putFile, listFiles, fileHeaders, readFile, longNote, NOTE_MAX } from "../src/files.js";
import { mcp } from "../src/mcp.js";
import { BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

function bucket() {
  const m = new Map();
  return { m,
    async put(key, body) { const buf = new Uint8Array(await new Response(body).arrayBuffer()); m.set(key, buf); return { size: buf.length }; },
    async get(key) { const b = m.get(key); return b ? { body: new Response(b).body, size: b.length, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) } : null; },
    async delete(key) { m.delete(key); } };
}
const fresh = () => { const { d, env } = world(); env.FILES = bucket(); seedAgents(d, ["Builder"]); return { d, env, db: tenantDb(env.DB, "northwind") }; };
const person = { name: "sam", kind: "person" };
const enc = (s) => new TextEncoder().encode(s);
const put = (db, env, c, name, type, s = "x") => putFile(db, env, person, c.id, { name, type, size: enc(s).length, body: new Response(enc(s)).body });
const LONG = "Undeliverable: " + "550 5.7.1 the message was refused. ".repeat(200);

test("mail and Markdown files are taken; a form's own text/plain still is not", async () => {
  const { db, env } = fresh();
  const c = await createCard(db, person, { title: "T" });
  for (const [name, type] of [["bounce.eml", "message/rfc822"], ["bounce.msg", "application/vnd.ms-outlook"], ["notes.md", "text/markdown"]]) {
    const f = await put(db, env, c, name, type);
    assert.deepEqual([f.name, f.type], [name, type]);
  }
  // A browser that does not know .msg or .md says application/octet-stream; the name says what it is.
  const g = await put(db, env, c, "other.msg", "application/octet-stream");
  assert.equal(g.type, "application/vnd.ms-outlook");
  await assert.rejects(put(db, env, c, "x.bin", "application/octet-stream"), (e) => e.status === 415);
  await assert.rejects(put(db, env, c, "x.txt", "text/plain"), (e) => e.status === 415);
  assert.ok(!("text/plain" in TYPES), "text/plain is a type a cross-site form can send");
  // Markdown opens as readable text, never as a page.
  const h = fileHeaders((await readFile(db, env, (await listFiles(db, c.id)).find((f) => f.name === "notes.md").id)).file, null);
  assert.deepEqual([h["content-type"], h["content-security-policy"]], ["text/plain; charset=utf-8", "default-src 'none'; sandbox"]);
});

test("a note past the limit is kept whole in an .md file under a short line", async () => {
  const { db, env } = fresh();
  const c = await createCard(db, person, { title: "T" });
  assert.equal(NOTE_MAX, 4000);
  await longNote(db, env, person, c.id, "short");
  assert.equal((await getCard(db, c.id)).log[0].text, "short");
  assert.deepEqual(await listFiles(db, c.id), []);
  const line = await longNote(db, env, person, c.id, LONG);
  line.text = (await getCard(db, c.id)).log.find((l) => l.id === line.id).text;
  assert.ok(line.text.length <= NOTE_MAX, "the pointer line is itself too long");
  assert.match(line.text, /^Long note \(\d+ characters\), kept whole in note-[\d-]+\.md\. It begins:\n\nUndeliverable: 550/);
  const [f] = await listFiles(db, c.id);
  assert.deepEqual([f.type, f.log_id], ["text/markdown", line.id]);
  assert.equal(new TextDecoder().decode(env.FILES.m.get(`northwind/${f.id}`)), LONG);
  delete env.FILES;
  await assert.rejects(longNote(db, env, person, c.id, LONG), (e) => e.status === 400 && /4000/.test(e.message));
});

test("from the board and over MCP a long note goes through, and an assistant reads the file as text", async () => {
  const { env, db } = fresh();
  const call = (path, body) => respond(new Request(`https://brain.test${path}`, { method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", "x-brain-tenant": "northwind", "x-brain-actor": "sam", "x-brain-role": "owner" }, body: body && JSON.stringify(body) }), env);
  const { card } = await (await call("/api/cards", { title: "T" })).json();
  const r = await call(`/api/cards/${card.id}/log`, { text: LONG });
  assert.equal(r.status, 201);
  const who = { tenant: "northwind", actor: "sam via Claude" };
  const tool = (name, args) => mcp(db, who, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, env);
  const out = await tool("add_log", { id: card.id, text: LONG, agent: "Builder" });
  assert.ok(!out.result.isError, JSON.stringify(out.result));
  const files = await listFiles(db, card.id);
  assert.equal(files.length, 2);
  assert.equal((await getCard(db, card.id)).log.length, 2);
  const seen = (await tool("get_file", { id: files[0].id })).result.content;
  assert.ok(seen.some((p) => p.type === "text" && p.text.includes(LONG)), "the assistant did not get the note's words");
});

test("the board's picker takes .eml, .msg and .md and sends them with their type", () => {
  for (const t of ["message/rfc822", "application/vnd.ms-outlook", "text/markdown"]) assert.ok(BOARD_JS.includes('"' + t + '"'), t);
  assert.match(BOARD_JS, /\.eml/);
  const typeOf = new Function(BOARD_JS.slice(BOARD_JS.indexOf("const BY_EXT"), BOARD_JS.indexOf("// end typeOf")) + "; return typeOf;")();
  assert.equal(typeOf({ name: "Bounce.MSG", type: "" }), "application/vnd.ms-outlook");
  assert.equal(typeOf({ name: "a.md", type: "" }), "text/markdown");
  assert.equal(typeOf({ name: "a.eml", type: "application/octet-stream" }), "message/rfc822");
  assert.equal(typeOf({ name: "a.png", type: "image/png" }), "image/png");
  assert.equal(typeOf({ name: "a.exe", type: "" }), "");
});

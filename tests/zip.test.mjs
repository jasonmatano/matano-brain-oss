// Card e485b324 (Sam, 23 Dec 2026: "make it so that it can take zip files. its easier to organize"). A zip sent to
// a card is unpacked onto it, folders kept in the names, and nothing in it is trusted.
import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { createCard } from "../src/cards.js";
import { TYPES, ZIP_MAX, listFiles, readFile } from "../src/files.js";
import { zipEntries, unzipEntry } from "../src/zip.js";
import { BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

// A zip made by hand, so a test can lie in it. Each file: { name, data, store, says (stated size), mode, locked }.
function zip(files) {
  const local = [], central = []; let at = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), data = Buffer.from(f.data ?? "x"), body = f.store ? data : deflateRawSync(data), size = f.says ?? data.length;
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(f.store ? 0 : 8, 8); l.writeUInt32LE(body.length, 18); l.writeUInt32LE(size, 22); l.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(f.locked ? 1 : 0, 8); c.writeUInt16LE(f.store ? 0 : 8, 10); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(size, 24);
    c.writeUInt16LE(name.length, 28); c.writeUInt32LE(((f.mode ?? 0) << 16) >>> 0, 38); c.writeUInt32LE(at, 42);
    local.push(l, name, body); central.push(c, name); at += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...local, cd, e]));
}
function bucket() {
  const m = new Map();
  return { m, async put(k, body) { const b = new Uint8Array(await new Response(body).arrayBuffer()); m.set(k, b); return { size: b.length }; },
    async get(k) { return m.has(k) ? { body: new Response(m.get(k)).body } : null; }, async delete(k) { m.delete(k); } };
}
const person = { name: "sam", kind: "person" };
async function setup(owner = "Builder") {
  const { d, env } = world(); env.FILES = bucket(); seedAgents(d, ["Builder"]);
  const db = tenantDb(env.DB, "northwind"), card = await createCard(db, person, { title: "T", ...(owner ? { owner } : {}) });
  const send = async (bytes, { type = "application/zip", name = "shots.zip", length = bytes.length } = {}) => {
    const r = await respond(new Request(`https://brain.test/api/cards/${card.id}/files?name=${encodeURIComponent(name)}`, {
      method: "POST", headers: { "content-type": type, "content-length": String(length), "x-brain-tenant": "northwind", "x-brain-actor": "sam", "x-brain-role": "owner" }, body: bytes }), env, { trustHeaders: true });
    return { status: r.status, data: await r.json() };
  };
  return { d, env, db, card, send, lines: () => db.all("SELECT * FROM card_log WHERE tenant_id = ?1 AND card_id = ?2 ORDER BY id", card.id) };
}

test("each file in a zip becomes a file on the card, its folder kept in the name", async () => {
  const { db, env, card, send, lines } = await setup();
  const r = await send(zip([{ name: "before/" , data: "" }, { name: "before/front.png", data: "one" }, { name: "after/front.PNG", data: "two", store: true }, { name: "notes.md", data: "# hi" }]));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const files = await listFiles(db, card.id);
  assert.deepEqual(files.map((f) => [f.name, f.type]).sort(), [["after - front.PNG", "image/png"], ["before - front.png", "image/png"], ["notes.md", "text/markdown"]]);
  const front = files.find((f) => f.name === "before - front.png");
  assert.equal(await new Response((await readFile(db, env, front.id)).body).text(), "one");
  const line = (await lines()).at(-1);
  assert.match(line.text, /^Unpacked shots\.zip: 3 files are now on this card: before - front\.png/);
  assert.equal(line.kind, "instruction", "the agent holding the card is told");
  assert.ok(files.every((f) => f.log_id === line.id));
  assert.equal(env.FILES.m.size, 3, "the zip itself is not kept");
});

test("more than ten files ride one line, and Windows' own zip type is taken", async () => {
  const { db, card, send } = await setup(null);
  const r = await send(zip(Array.from({ length: 11 }, (_, i) => ({ name: `s${i}.jpg` }))), { type: "application/x-zip-compressed" });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const files = await listFiles(db, card.id);
  assert.equal(files.length, 11); assert.ok(files.every((f) => f.log_id === r.data.line_id));
});

test("what is not safe or not taken is skipped and named; Mac extras are passed over in silence", async () => {
  const { db, card, send, lines } = await setup();
  const r = await send(zip([{ name: "ok.png" }, { name: "../up.png" }, { name: "a/..\\..\\b.png" }, { name: "/root.png" }, { name: "C:\\x.png" }, { name: "link.png", mode: 0xa1ff }, { name: "locked.png", locked: true },
    { name: "inner.zip" }, { name: "page.html" }, { name: "pic.svg" }, { name: "constructor" }, { name: "empty.png", data: "" }, { name: "liar.png", data: "x".repeat(5000), says: 10 }, { name: "big.md", says: TYPES["text/markdown"] + 1 },
    { name: "__MACOSX/._ok.png" }, { name: "__MACOSX/ok.png" }, { name: ".DS_Store" }]));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual((await listFiles(db, card.id)).map((f) => f.name), ["ok.png"]);
  assert.equal(r.data.skipped.length, 13);
  const text = (await lines()).at(-1).text;
  for (const re of [/up\.png \(its path leaves/, /root\.png \(its path/, /x\.png \(its path/, /link\.png \(a link/, /locked\.png \(locked/, /inner\.zip \(a zip inside/, /page\.html \(not a kind/, /pic\.svg \(not a kind/, /liar\.png \(.*larger than it said/, /big\.md \(larger than 5 MB/]) assert.match(text, re);
  assert.doesNotMatch(text, /MACOSX|DS_Store/);
});

test("a zip bomb stops at the size it stated", async () => {
  const bytes = zip([{ name: "bomb.png", data: Buffer.alloc(20 * 1024 * 1024), says: 100 }]);
  await assert.rejects(unzipEntry(bytes, zipEntries(bytes)[0]), /larger than it said/);
});

test("at most 40 files are taken from one zip, and the log line stays within its length", async () => {
  const { db, card, send, lines } = await setup();
  const r = await send(zip(Array.from({ length: 45 }, (_, i) => ({ name: `${"long".repeat(35)}${i}.png` }))));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await listFiles(db, card.id)).length, 40); assert.equal(r.data.skipped.length, 5);
  const text = (await lines()).at(-1).text;
  assert.ok(text.length <= 4000); assert.match(text, / and \d+ more/);
});

test("a zip with nothing to keep, a broken one and one too large are refused, and nothing is written", async () => {
  const { db, card, send, lines } = await setup(), before = (await lines()).length;
  let r = await send(zip([{ name: "a.exe" }])); assert.equal(r.status, 400); assert.match(r.data.error, /nothing in that zip.*a\.exe/);
  r = await send(new Uint8Array(500)); assert.equal(r.status, 400); assert.match(r.data.error, /not a zip/);
  r = await send(zip([{ name: "a.png" }]), { length: ZIP_MAX + 1 }); assert.equal(r.status, 413);
  assert.equal((await listFiles(db, card.id)).length, 0); assert.equal((await lines()).length, before);
});

test("the page offers zips, and a zip sent alone still sends words", () => {
  assert.match(BOARD_JS, new RegExp(`const ZIP = "application/zip", ZIP_MAX = ${ZIP_MAX};`));
  assert.match(BOARD_JS, /\.md,\.zip," \+ ZIP/);
  assert.equal((BOARD_JS.match(/"Sent a zip file\."/g) || []).length, 2);
  const at = BOARD_JS.indexOf("const BY_EXT"), typeOf = new Function(BOARD_JS.slice(at, BOARD_JS.indexOf("// end typeOf")) + "; return typeOf;")();
  assert.equal(typeOf({ name: "a.ZIP", type: "" }), "application/zip");
  assert.equal(typeOf({ name: "a.zip", type: "application/x-zip-compressed" }), "application/zip");
});

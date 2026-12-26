// P13: files on cards. What may be stored and how large, that a file is read
// only from inside its own workspace and never run as a page, that it can ride
// a log line, and that an assistant can look at a picture over MCP.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { createCard } from "../src/cards.js";
import { TYPES, putFile, readFile, removeFile, listFiles, fileHeaders } from "../src/files.js";
import { mcp } from "../src/mcp.js";
import { world, seedAgents } from "./helpers/d1.mjs";

// A bucket that keeps bytes in memory and answers the parts of R2 the Worker uses.
function bucket() {
  const m = new Map();
  return { m,
    async put(key, body, opts) { const buf = new Uint8Array(await new Response(body).arrayBuffer()); m.set(key, { buf, type: opts && opts.httpMetadata && opts.httpMetadata.contentType }); return { size: buf.length }; },
    async get(key, opts) {
      const o = m.get(key); if (!o) return null;
      const r = opts && opts.range ? o.buf.subarray(opts.range.offset, opts.range.offset + opts.range.length) : o.buf;
      return { body: new Response(r).body, size: o.buf.length, arrayBuffer: async () => r.buffer.slice(r.byteOffset, r.byteOffset + r.byteLength) };
    },
    async delete(key) { m.delete(key); } };
}
const fresh = () => { const { d, env } = world(); env.FILES = bucket(); seedAgents(d, ["Builder"]); return { d, env, db: tenantDb(env.DB, "northwind"), other: tenantDb(env.DB, "acme") }; };
const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
const bytes = (n, fill = 7) => new Uint8Array(n).fill(fill);
const png = (n = 10) => ({ name: "shot.png", type: "image/png", size: n, body: new Response(bytes(n)).body });
const text = async (body) => new Uint8Array(await new Response(body).arrayBuffer());

test("only photos, videos and PDFs are taken, within their size, and never something that can carry script", async () => {
  const { db, env } = fresh();
  const c = await createCard(db, person, { title: "T" });
  for (const type of ["image/svg+xml", "text/html", "application/javascript", "application/zip", "", undefined]) {
    await assert.rejects(putFile(db, env, person, c.id, { ...png(), type }), is(415), String(type));
  }
  assert.ok(!("image/svg+xml" in TYPES) && !("text/html" in TYPES));
  await assert.rejects(putFile(db, env, person, c.id, { ...png(), size: Number.NaN }), is(411));
  await assert.rejects(putFile(db, env, person, c.id, { ...png(), size: TYPES["image/png"] + 1 }), is(413));
  await assert.rejects(putFile(db, env, person, c.id, { name: "v.mp4", type: "video/mp4", size: TYPES["video/mp4"] + 1, body: new Response(bytes(1)).body }), is(413));
  await assert.rejects(putFile(db, env, person, "nope", png()), is(404));
  // Ten bytes declared, forty sent: it does not stay.
  await assert.rejects(putFile(db, env, person, c.id, { ...png(10), body: new Response(bytes(40)).body }), is(400, /not the size/));
  assert.equal(env.FILES.m.size, 0, "a refused file was left in the bucket");
  assert.deepEqual(await listFiles(db, c.id), []);
  const f = await putFile(db, env, person, c.id, { ...png(), name: "../../etc/pass\"wd.png", type: "image/png; charset=binary" });
  assert.deepEqual([f.name, f.type, f.size, f.uploaded_by, f.url], ["passwd.png", "image/png", 10, "sam", `/api/files/${f.id}`]);
  assert.deepEqual([...env.FILES.m.keys()], [`northwind/${f.id}`], "the key is the tenant and the id, nothing a caller sent");
  delete env.FILES;
  await assert.rejects(putFile(db, env, person, c.id, png()), is(503, /not set up/));
});

test("a file is read only inside its own workspace, with headers that stop it running, and a range for video", async () => {
  const { db, other, env } = fresh();
  const c = await createCard(db, person, { title: "T" });
  const f = await putFile(db, env, person, c.id, { name: "clip.mp4", type: "video/mp4", size: 100, body: new Response(Uint8Array.from({ length: 100 }, (_, i) => i)).body });
  await assert.rejects(readFile(other, env, f.id), is(404), "another workspace read the file");
  assert.deepEqual(await listFiles(other, c.id), []);
  const whole = await readFile(db, env, f.id);
  assert.equal((await text(whole.body)).length, 100);
  const h = fileHeaders(whole.file, null);
  assert.deepEqual([h["content-type"], h["x-content-type-options"], h["content-security-policy"], h["cache-control"], h["content-length"]], ["video/mp4", "nosniff", "default-src 'none'; sandbox", "private, max-age=3600", "100"]);
  const part = await readFile(db, env, f.id, "bytes=10-19");
  assert.deepEqual([...await text(part.body)], [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  assert.equal(fileHeaders(part.file, part.range)["content-range"], "bytes 10-19/100");
  assert.deepEqual([...await text((await readFile(db, env, f.id, "bytes=-5")).body)], [95, 96, 97, 98, 99]);
  assert.equal((await readFile(db, env, f.id, "bytes=500-600")).range, null, "a range past the end was honored");
});

test("over HTTP: signed out there is no file; a file rides a log line; a person removes any file, an assistant only its own", async () => {
  const { d, env } = fresh();
  const call = (path, { method = "GET", body, role = "owner", actor = "sam", headers = {}, raw } = {}) => respond(new Request(`https://brain.test${path}`, {
    method, headers: { "content-type": "application/json", "x-brain-tenant": "northwind", "x-brain-actor": actor, "x-brain-role": role, ...headers },
    body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body),
  }), env);
  const { card } = await (await call("/api/cards", { method: "POST", body: { title: "T" } })).json();
  const up = (name, type = "image/png", who = {}) => call(`/api/cards/${card.id}/files?name=${name}`, { method: "POST", raw: bytes(12), headers: { "content-type": type, "content-length": "12" }, ...who });
  assert.equal((await up("a.svg", "image/svg+xml")).status, 415);
  // A form's own content types are still refused everywhere, the upload path included.
  assert.equal((await up("a.txt", "text/plain")).status, 415);
  assert.equal((await call("/api/cards", { method: "POST", raw: "title=x", headers: { "content-type": "image/png" } })).status, 415, "a non-JSON write got past the guard on another path");
  const a = (await (await up("a.png")).json()).file, b = (await (await up("b.png", "image/png", { role: "assistant", actor: "bot" })).json()).file;
  const line = await (await call(`/api/cards/${card.id}/log`, { method: "POST", body: { text: "", files: [a.id] } })).json();
  const full = (await (await call(`/api/cards/${card.id}`)).json()).card;
  assert.deepEqual(full.files.map((f) => [f.name, f.log_id]), [["a.png", line.id], ["b.png", null]]);
  assert.equal(full.log[0].text, "Sent a file.");
  const got = await call(`/api/files/${a.id}`);
  assert.deepEqual([got.status, got.headers.get("content-type"), got.headers.get("content-security-policy")], [200, "image/png", "default-src 'none'; sandbox"]);
  assert.equal((await call(`/api/files/${a.id}`, { headers: { range: "bytes=0-3" } })).status, 206);
  const anon = await respond(new Request(`https://brain.test/api/files/${a.id}`), { ...env, DEV_AUTH: undefined });
  assert.equal(anon.status, 401, "a file was served to somebody signed out");
  const acme = await respond(new Request(`https://brain.test/api/files/${a.id}`, { headers: { "x-brain-tenant": "acme", "x-brain-actor": "x" } }), env);
  assert.equal(acme.status, 404, "a file was served to another workspace");
  assert.equal((await call(`/api/files/${a.id}/remove`, { method: "POST", role: "assistant", actor: "bot", body: {} })).status, 403);
  assert.equal((await call(`/api/files/${b.id}/remove`, { method: "POST", role: "assistant", actor: "bot", body: {} })).status, 200);
  assert.equal((await call(`/api/files/${a.id}/remove`, { method: "POST", body: {} })).status, 200);
  assert.equal((await call(`/api/files/${a.id}`)).status, 404);
  assert.equal(env.FILES.m.size, 0, "removed files left their bytes behind");
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM files WHERE removed_at IS NOT NULL").get().n, 2, "the record of a removed file was deleted");
});

test("an assistant looks at a picture over MCP, and is told plainly when a file is not one it can see", async () => {
  const { db, env } = fresh();
  const c = await createCard(db, person, { title: "T" });
  const pic = await putFile(db, env, person, c.id, { name: "shot.png", type: "image/png", size: 3, body: new Response(Uint8Array.of(1, 2, 3)).body });
  const vid = await putFile(db, env, person, c.id, { name: "clip.mp4", type: "video/mp4", size: 3, body: new Response(bytes(3)).body });
  const who = { tenant: "northwind", actor: "sam via Claude" };
  const ask = (id) => mcp(db, who, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_file", arguments: { id } } }, env);
  const seen = (await ask(pic.id)).result.content;
  assert.deepEqual(seen.map((b) => b.type), ["text", "image"]);
  assert.deepEqual([seen[1].data, seen[1].mimeType], [btoa("\u0001\u0002\u0003"), "image/png"]);
  const not = (await ask(vid.id)).result.content;
  assert.deepEqual(not.map((b) => b.type), ["text"]);
  assert.match(not[0].text, /not a picture small enough to show here/);
  assert.equal((await ask("nope")).result.isError, true);
  const card = JSON.parse((await mcp(db, who, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_card", arguments: { id: c.id } } }, env)).result.content[0].text);
  assert.deepEqual(card.files.map((f) => f.name), ["shot.png", "clip.mp4"]);
  await removeFile(db, env, bot, (await putFile(db, env, bot, c.id, png())).id);
});

test("only src/files.js names the file bucket", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const src = new URL("../src/", import.meta.url);
  for (const f of readdirSync(src)) if (f !== "files.js") assert.doesNotMatch(readFileSync(new URL(f, src), "utf8"), /env\.FILES|\.FILES\b/, f);
});

test("an assistant puts a picture on a card in base64, an ask shows it, and an ask may not point at a chat", async () => {
  const { putFileBase64 } = await import("../src/files.js");
  const { askPerson, listAsks } = await import("../src/asks.js");
  const { db, env } = fresh();
  const c = await createCard(db, bot, { title: "Realtor portrait", lane: "progress", owner: "Builder", action: "Pick a portrait" });
  const b64 = Buffer.from(bytes(1200, 3)).toString("base64");
  const f = await putFileBase64(db, env, bot, c.id, { name: "option-b.png", type: "image/png", data: "data:image/png;base64," + b64 });
  assert.deepEqual([f.card_id, f.size, f.uploaded_by_kind], [c.id, 1200, "assistant"]);
  await assert.rejects(putFileBase64(db, env, bot, c.id, { name: "x.png", type: "image/png", data: "not base64 at all!" }), is(400, /base64/));
  // P211: these pass the character check but atob refuses them; that was a 500 on 8 Dec.
  for (const bad of ["abcde", "abc==", "abcd="]) await assert.rejects(putFileBase64(db, env, bot, c.id, { name: "x.png", type: "image/png", data: bad }), is(400, /base64/), bad);
  const pick = { kind: "decision", text: "Which portrait should the realtor example card use on the site?", then: "The engineer puts that portrait on staging.", options: [{ label: "A", means: "Auburn hair, black blazer" }, { label: "B", means: "Beige blazer, blue backdrop" }], because: "A reads as the most professional at small size." };
  await assert.rejects(askPerson(db, bot, c.id, [{ ...pick, text: "Which portrait should it use? Screenshots in chat." }]), is(400, /chat the person cannot see/));
  await assert.rejects(askPerson(db, bot, c.id, [{ ...pick, files: ["not-a-file-on-this-card"] }]), is(400, /not on this card/));
  await askPerson(db, bot, c.id, [{ ...pick, files: [f.id] }]);
  const [open] = await listAsks(db);
  assert.deepEqual(open.files, [f.id]);
  assert.deepEqual(open.file_list.map((x) => [x.id, x.url]), [[f.id, `/api/files/${encodeURIComponent(f.id)}`]]);
});

// READ_ONLY (src/readonly.js, project afec3d3d): a board that can be read and exported but not changed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { respond } from "../src/index.js";
import { mcp, TOOLS } from "../src/mcp.js";
import { readOnly } from "../src/readonly.js";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const SAM = { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com" };
const bot = { name: "sam via Claude", kind: "assistant", agent: "Builder" };
async function closed(value = "1") {
  const { d, env } = world(); seedAgents(d, ["Builder"]);
  d.prepare("INSERT INTO members (tenant_id, email, role) VALUES ('northwind', 'sam+claude@northwindit.com', 'assistant')").run();
  const db = tenantDb(env.DB, "northwind");
  const card = await createCard(db, bot, { title: "Order the sign", lane: "queued", action: "go" }, { rules: false });
  // Work a poll would otherwise do: a pending card whose time has come, and a finished day with no Work log.
  const late = await createCard(db, bot, { title: "Back on Monday", lane: "queued", action: "go" }, { rules: false });
  d.prepare("UPDATE cards SET lane = 'pending', pend_until = '2020-01-01 00:00:00', pend_from = 'queued', pend_by = 'sam@northwindit.com' WHERE id = ?").run(late.id);
  d.prepare("UPDATE events SET at = datetime('now', '-1 day')").run();
  if (value !== null) env.READ_ONLY = value;
  const call = (path, method = "GET", json, extra = {}) => respond(new Request("https://brain.test" + path, { method, headers: { ...SAM, ...extra, ...(json ? { "content-type": "application/json" } : {}) }, body: json ? JSON.stringify(json) : undefined }), env);
  const tool = async (name, args = {}) => (await mcp(db, { tenant: "northwind", actor: "sam via Claude", role: "assistant", scope: "cards" }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, env)).result;
  const tables = d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((t) => t.name).filter((n) => !/^sqlite_/.test(n));
  const all = () => JSON.stringify(tables.map((t) => [t, d.prepare(`SELECT * FROM "${t}"`).all()]));
  return { d, env, db, card, call, tool, all };
}

test("it is off unless it is set, and our words or the setter's are shown", () => {
  for (const v of [undefined, "", " ", "0", "no", "OFF", "false"]) assert.equal(readOnly({ READ_ONLY: v }), null, String(v));
  assert.equal(readOnly(null), null);
  assert.match(readOnly({ READ_ONLY: "1" }), /^This board is read only right now\. Nothing can be changed/);
  assert.match(readOnly({ READ_ONLY: "Write to help@acme.test." }), /^Write to help@acme\.test\. Nothing can be changed/);
});

test("every write under /api/ is refused with the reason, and nothing changes", async () => {
  const w = await closed("Write to help@acme.test."), before = w.all();
  // Every path in the router, so a write added later is tried too.
  const paths = [...new Set([...readFileSync(new URL("../src/index.js", import.meta.url), "utf8").matchAll(/path === "(\/api\/[^"]+)"/g)].map((m) => m[1]))];
  assert.ok(paths.length > 20);
  for (const p of [...paths, `/api/cards/${w.card.id}`, `/api/cards/${w.card.id}/log`, "/api/agents/Builder/remove", "/api/settings/roles", "/api/cards"]) {
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) {
      const r = await w.call(p, m, { title: "x", text: "x" });
      assert.equal(r.status, 403, `${m} ${p}`); assert.match((await r.json()).error, /help@acme\.test/);
    }
  }
  assert.equal((await w.call(`/api/cards/${w.card.id}/files?name=a.png`, "POST", null, { "content-type": "image/png" })).status, 403);
  assert.equal(w.all(), before);
});

test("everything can still be read and exported, and reading changes nothing", async () => {
  const w = await closed(), before = w.all();
  for (const p of ["/api/me", "/api/cards", `/api/cards/${w.card.id}`, "/api/pending", "/api/projects", "/api/agents", "/api/asks", "/api/notes", "/api/ideas", "/api/knowledge", "/api/today", "/api/talk", "/api/watch", "/api/recap", "/api/settings", "/api/members", "/api/tokens", "/api/library?q=sign", "/api/learned", "/api/clients", "/api/export.json", "/api/export.md"]) assert.equal((await w.call(p)).status, 200, p);
  const wake = await w.call("/api/wake?agents=Builder&instance=host:1", "GET", null, { "x-brain-role": "assistant" });
  assert.deepEqual([wake.status, (await wake.json()).agents], [200, []]);
  assert.match(await (await w.call("/api/export.md")).text(), /Order the sign/);
  assert.match((await (await w.call("/api/me")).json()).read_only, /read only/);
  assert.equal(w.all(), before);
});

test("an assistant can use the reading tools only, and is told why", async () => {
  const w = await closed(), before = w.all(), reads = TOOLS.filter((t) => t.annotations && t.annotations.readOnlyHint), writes = TOOLS.filter((t) => !reads.includes(t));
  assert.ok(writes.some((t) => t.name === "check_in") && writes.some((t) => t.name === "update_card") && writes.length > 10);
  for (const t of writes) { const r = await w.tool(t.name, { agent: "Builder" }); assert.equal(r.isError, true, t.name); assert.match(r.content[0].text, /read only.*list_cards/s, t.name); }
  for (const t of reads) { const r = await w.tool(t.name, { id: w.card.id, q: "sign" }); assert.ok(!r.isError || !/read only/.test(r.content[0].text), t.name); }
  assert.match((await w.tool("export_board")).content[0].text, /Order the sign/);
  assert.equal(w.all(), before);
});

test("an owner can still take a token back", async () => {
  const w = await closed(null), made = await (await w.call("/api/tokens", "POST", { email: "sam+claude@northwindit.com" })).json();
  assert.ok(made.token && made.token.id, JSON.stringify(Object.keys(made)));
  w.env.READ_ONLY = "1";
  assert.equal((await w.call(`/api/tokens/${made.token.id}/revoke`, "POST", {})).status, 200);
  assert.equal((await w.call("/api/tokens", "POST", { name: "New" })).status, 403);
});

test("without the setting the same calls work, so the checks above can fail", async () => {
  const w = await closed(null), before = w.all();
  assert.equal((await (await w.call("/api/me")).json()).read_only, undefined);
  assert.equal((await w.call("/api/pending")).status, 200); assert.notEqual(w.all(), before, "the pending card came back");
  assert.ok(!(await w.tool("check_in", { agent: "Builder" })).isError);
});

test("the page shows the notice as text", () => {
  assert.match(BOARD_HTML, /<p id="readonly"[^>]*role="status" hidden>/);
  assert.match(BOARD_JS, /\$\("#readonly"\)\.textContent = me\.read_only/);
});

// The HTTP layer: P1 answers nobody without DEV_AUTH, and the routes carry the
// cards API's answers through, 409 with the current card included.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import worker from "../src/index.js";
import { world } from "./helpers/d1.mjs";

const req = (path, { method = "GET", tenant = "northwind", actor = "sam", body } = {}) => new Request(`https://brain.test${path}`, {
  method, headers: { "x-brain-tenant": tenant, "x-brain-actor": actor, "content-type": "application/json" },
  body: body && method !== "GET" ? JSON.stringify(body) : undefined,
});

test("without DEV_AUTH every route is refused, and the settings files never set it", async () => {
  const { env } = world();
  delete env.DEV_AUTH;
  for (const [path, method] of [["/api/cards", "GET"], ["/api/cards", "POST"], ["/api/export.md", "GET"], ["/api/cards/x/log", "POST"]]) {
    assert.equal((await worker.fetch(req(path, { method, body: { title: "x" } }), env)).status, 401, `${method} ${path}`);
  }
  // A fresh copy of the repo has only the example; an install has its own wrangler.toml beside it.
  for (const f of ["wrangler.example.toml", "wrangler.toml"]) {
    const at = new URL("../" + f, import.meta.url);
    if (f === "wrangler.example.toml" || existsSync(at)) assert.doesNotMatch(readFileSync(at, "utf8"), /DEV_AUTH/, f);
  }
});

test("an unknown tenant is 404, and the actor comes from the caller, never the body", async () => {
  const { env } = world();
  assert.equal((await worker.fetch(req("/api/cards", { tenant: "nobody" }), env)).status, 404);
  assert.equal((await worker.fetch(req("/api/cards", { method: "POST", actor: "codex", body: { title: "x", actor: "mallory" } }), env)).status, 400);
  const made = await (await worker.fetch(req("/api/cards", { method: "POST", actor: "codex", body: { title: "x" } }), env)).json();
  assert.equal(made.card.updated_by, "codex");
});

test("PATCH with a stale version answers 409 and the card as it is now", async () => {
  const { env } = world();
  const { card } = await (await worker.fetch(req("/api/cards", { method: "POST", body: { title: "x" } }), env)).json();
  assert.equal((await worker.fetch(req(`/api/cards/${card.id}`, { method: "PATCH", body: { if_version: 1, patch: { lane: "queued" } } }), env)).status, 200);
  const stale = await worker.fetch(req(`/api/cards/${card.id}`, { method: "PATCH", body: { if_version: 1, patch: { lane: "done" } } }), env);
  assert.equal(stale.status, 409);
  const b = await stale.json();
  assert.equal(b.current.lane, "queued");
  assert.equal(b.current.version, 2);
});

test("the export is read only, Markdown and JSON, and grouped by lane", async () => {
  const { env } = world();
  const { card } = await (await worker.fetch(req("/api/cards", { method: "POST", body: { title: "Rewire", lane: "progress", ref: "#1577", owner: "claude", action: "Rewire it" } }), env)).json();
  await worker.fetch(req(`/api/cards/${card.id}/log`, { method: "POST", actor: "claude", body: { text: "Opened." } }), env);
  const md = await (await worker.fetch(req("/api/export.md"), env)).text();
  assert.match(md, /^# Board: Acme Group\n/, "the workspace's name, not its id");
  assert.match(md, /## progress \(1\)\n\n### Rewire \(#1577\)/);
  assert.match(md, /claude: Opened\./);
  const js = await (await worker.fetch(req("/api/export.json"), env)).json();
  assert.equal(js.tenant, "northwind");
  assert.deepEqual(js.cards.map((c) => [c.title, c.log.length]), [["Rewire", 1]]);
  assert.equal((await worker.fetch(req("/api/export.md", { method: "POST" }), env)).status, 404);
});

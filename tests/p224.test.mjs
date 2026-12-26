// P224 (card 4ddf236f): Ask the Brain says whether it reached the CRM. On 12 Dec, with the key set, Sam asked "What
// proposals have we sent, and which were signed?" and the answer came only from cards. Nothing showed whether the keys
// were missing on the Worker, the CRM refused them, or Claude never asked. Now the answer carries crm: off, read,
// unused, or the refusals, the chat shows it under the answer, and a refusal is kept in errors, which an Engineer's
// check_in lists.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { askBrain } from "../src/askbrain.js";
import { recentErrors } from "../src/errors.js";
import { world } from "./helpers/d1.mjs";

const me = { name: "sam", kind: "person" };
const CRM = "https://crm.example";
const keys = (env) => Object.assign(env, { ANTHROPIC_API_KEY: "k", CRM_ORIGIN: CRM, CRM_ACCESS_CLIENT_ID: "id.access", CRM_ACCESS_CLIENT_SECRET: "shh" });

function stage(toolCalls, final, crm = () => ({ status: 200, body: { ok: true } })) {
  let turn = 0;
  return async (url, init = {}) => {
    if (String(url).startsWith(CRM)) {
      const r = crm(String(url));
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
    }
    const t = toolCalls[turn++];
    const body = t ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu" + turn, name: t.name, input: t.input }] }
      : { stop_reason: "end_turn", content: [{ type: "text", text: final }] };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
}

async function fresh() {
  const { env } = world();
  const db = tenantDb(env.DB, "northwind");
  await createCard(db, me, { title: "Proposal for Smith Accounting", lane: "backlog" });
  return { env, db };
}

test("without the CRM keys the answer says the CRM is off", async () => {
  const { env, db } = await fresh(); env.ANTHROPIC_API_KEY = "k"; env.CRM_ORIGIN = CRM;
  const r = await askBrain(env, db, "smith accounting proposal", { fetchFn: stage([], "From the board [card 00000000].") });
  assert.deepEqual(r.crm, { on: false, read: [], refused: [] });
});

test("a CRM read that works is named in the answer's crm", async () => {
  const { env, db } = await fresh(); keys(env);
  const r = await askBrain(env, db, "smith accounting proposal", { fetchFn: stage([{ name: "crm_proposals", input: {} }], "Two sent [crm].") });
  assert.deepEqual(r.crm, { on: true, read: ["crm_proposals"], refused: [] });
  assert.equal((await recentErrors(db)).length, 0);
});

test("a CRM refusal is named in the answer's crm and kept in errors with its status", async () => {
  const { env, db } = await fresh(); keys(env);
  const r = await askBrain(env, db, "smith accounting proposal",
    { fetchFn: stage([{ name: "crm_proposals", input: {} }], "The CRM did not answer.", () => ({ status: 403, body: { error: "forbidden" } })) });
  assert.deepEqual(r.crm, { on: true, read: [], refused: ["crm_proposals 403"] });
  const errs = await recentErrors(db);
  assert.equal(errs.length, 1);
  assert.equal(errs[0].path, "/api/ask");
  assert.match(errs[0].message, /crm_proposals.*403/);
  assert.doesNotMatch(errs[0].message, /shh/);
});

test("with the CRM on but not asked, crm says so", async () => {
  const { env, db } = await fresh(); keys(env);
  const r = await askBrain(env, db, "smith accounting proposal", { fetchFn: stage([], "From the board.") });
  assert.deepEqual(r.crm, { on: true, read: [], refused: [] });
});

test("the chat shows under the answer whether it read the CRM", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/board.js", import.meta.url), "utf8");
  assert.match(src, /Not connected to the CRM/);
  assert.match(src, /The CRM refused/);
  assert.match(src, /Read from the CRM/);
});

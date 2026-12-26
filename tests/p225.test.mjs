// P225 (card 4ddf236f): on 12 Dec Sam's test answer said "Read from the CRM" while the CRM had sent back its
// Cloudflare Access sign-in page, not data. The fetch followed Access's redirect to a 200 HTML page, which counted as
// a read. Now the CRM is asked without following redirects, and only a JSON answer counts as read: a redirect or a
// page that is not JSON is a refusal, named in the answer and kept in errors.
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

function stage(crm, seenInit = []) {
  let turn = 0;
  return async (url, init = {}) => {
    if (String(url).startsWith(CRM)) { seenInit.push(init); return crm(init); }
    turn++;
    const body = turn === 1 ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu1", name: "crm_proposals", input: {} }] }
      : { stop_reason: "end_turn", content: [{ type: "text", text: "Answer." }] };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
}

async function fresh() {
  const { env } = world();
  const db = tenantDb(env.DB, "northwind");
  await createCard(db, me, { title: "Proposal for Smith Accounting", lane: "backlog" });
  keys(env);
  return { env, db };
}

const signIn = () => new Response("<!doctype html><title>Sign in | Cloudflare Access</title>", { status: 200, headers: { "content-type": "text/html" } });

test("the CRM is asked without following a redirect", async () => {
  const { env, db } = await fresh();
  const inits = [];
  await askBrain(env, db, "smith accounting proposal", { fetchFn: stage(() => new Response("[]", { status: 200, headers: { "content-type": "application/json" } }), inits) });
  assert.equal(inits.length, 1);
  assert.equal(inits[0].redirect, "manual");
});

test("a sign-in page instead of data is a refusal, not a read", async () => {
  const { env, db } = await fresh();
  const r = await askBrain(env, db, "smith accounting proposal", { fetchFn: stage(signIn) });
  assert.deepEqual(r.crm.read, []);
  assert.deepEqual(r.crm.refused, ["crm_proposals 200 sign-in page"]);
  const errs = await recentErrors(db);
  assert.equal(errs.length, 1);
  assert.match(errs[0].message, /sign-in page/);
});

test("a redirect to sign in is a refusal with its status", async () => {
  const { env, db } = await fresh();
  const r = await askBrain(env, db, "smith accounting proposal",
    { fetchFn: stage(() => new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/login" } })) });
  assert.deepEqual(r.crm.read, []);
  assert.deepEqual(r.crm.refused, ["crm_proposals 302"]);
});

test("JSON data still counts as read", async () => {
  const { env, db } = await fresh();
  const r = await askBrain(env, db, "smith accounting proposal",
    { fetchFn: stage(() => new Response(JSON.stringify({ proposals: [] }), { status: 200, headers: { "content-type": "application/json; charset=utf-8" } })) });
  assert.deepEqual(r.crm, { on: true, read: ["crm_proposals"], refused: [] });
});

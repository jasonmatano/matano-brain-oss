// P223 (card 4ddf236f): Ask the Brain reads the CRM. Sam, 11 Dec, chose "CRM now, Syncro next": with the CRM's
// read-only service token set, Claude can look up a business, one firm's record and the spec sites built, and each
// fact it takes from there says it came from the CRM. The token is a CRM member with the readonly role, so the CRM
// itself refuses any write; the Brain only ever sends GET as well.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { askBrain } from "../src/askbrain.js";
import { world } from "./helpers/d1.mjs";

const me = { name: "sam", kind: "person" };
const CRM = "https://crm.example";
const keys = (env) => Object.assign(env, { ANTHROPIC_API_KEY: "k", CRM_ORIGIN: CRM, CRM_ACCESS_CLIENT_ID: "id.access", CRM_ACCESS_CLIENT_SECRET: "shh" });

// Claude asks for the tools in order, then answers; the CRM answers each read.
function stage(toolCalls, final, crm = () => ({ status: 200, body: { ok: true } })) {
  const claudeSent = [], crmSent = [];
  let turn = 0;
  const fn = async (url, init = {}) => {
    if (String(url).startsWith(CRM)) {
      crmSent.push({ url: String(url), init });
      const r = crm(String(url));
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
    }
    claudeSent.push(JSON.parse(init.body));
    const t = toolCalls[turn++];
    const body = t ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu" + turn, name: t.name, input: t.input }] }
      : { stop_reason: "end_turn", content: [{ type: "text", text: final }] };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { fn, claudeSent, crmSent };
}

async function fresh() {
  const { env } = world();
  const db = tenantDb(env.DB, "northwind");
  await createCard(db, me, { title: "Spec site for Smith Accounting", lane: "backlog" });
  return { env, db };
}

test("with the CRM token set, Claude can read a firm from the CRM, with GET and the Access headers only", async () => {
  const { env, db } = await fresh(); keys(env);
  const s = stage([{ name: "crm_find_firms", input: { q: "Smith Accounting" } }, { name: "crm_firm", input: { domain: "smithcpa.com" } }],
    "Smith Accounting is in the CRM as a lead with no spec site yet [crm smithcpa.com].",
    (url) => ({ status: 200, body: url.includes("view=one") ? { domain: "smithcpa.com", stage: "lead", report_json: "x".repeat(50000) } : { rows: [{ domain: "smithcpa.com", business_name: "Smith Accounting" }] } }));
  const r = await askBrain(env, db, "does smith accounting have a spec site", { fetchFn: s.fn });
  assert.equal(r.answered, true);
  assert.match(r.answer, /\(CRM: smithcpa\.com\)/);
  assert.doesNotMatch(r.answer, /\[crm/);
  assert.deepEqual(s.claudeSent[0].tools.map((t) => t.name), ["crm_find_firms", "crm_firm", "crm_proposals", "crm_agreements", "crm_spec_sites"]);
  assert.equal(s.crmSent.length, 2);
  assert.equal(s.crmSent[0].url, CRM + "/api/admin/outreach?view=list&q=Smith+Accounting");
  assert.equal(s.crmSent[1].url, CRM + "/api/admin/outreach?view=one&domain=smithcpa.com");
  for (const c of s.crmSent) {
    assert.equal(c.init.method, "GET");
    assert.equal(c.init.body, undefined);
    assert.equal(c.init.headers["CF-Access-Client-Id"], "id.access");
    assert.equal(c.init.headers["CF-Access-Client-Secret"], "shh");
  }
  // What the CRM said went back to Claude as the tool's result, cut down to a size Claude can read.
  const back = s.claudeSent[2].messages.at(-1).content[0];
  assert.equal(back.type, "tool_result"); assert.equal(back.tool_use_id, "tu2");
  assert.ok(back.content.length < 9000, "a huge CRM field was not cut");
  assert.match(back.content, /"stage":"lead"/);
});

test("without the CRM token there are no CRM tools and the CRM is never called", async () => {
  const { env, db } = await fresh(); env.ANTHROPIC_API_KEY = "k"; env.CRM_ORIGIN = CRM;
  const s = stage([], "On the board only [card 00000000].");
  await askBrain(env, db, "smith accounting spec site", { fetchFn: s.fn });
  assert.equal(s.claudeSent.length, 1);
  assert.equal(s.claudeSent[0].tools, undefined);
  assert.equal(s.crmSent.length, 0);
});

test("with the CRM on, a question nothing on the board matches still goes to Claude", async () => {
  const { env, db } = await fresh(); keys(env);
  const s = stage([{ name: "crm_find_firms", input: { q: "Zeppelin Bakery" } }], "Zeppelin Bakery is not in the CRM yet.", () => ({ status: 200, body: { rows: [] } }));
  const r = await askBrain(env, db, "is zeppelin bakery in the crm", { fetchFn: s.fn });
  assert.equal(r.answered, true);
  assert.equal(s.crmSent.length, 1);
});

test("a CRM refusal or an unknown tool goes back to Claude as an error, and it still answers", async () => {
  const { env, db } = await fresh(); keys(env);
  const s = stage([{ name: "crm_spec_sites", input: {} }, { name: "crm_delete_firm", input: { domain: "smithcpa.com" } }], "I could not read the CRM just now.",
    () => ({ status: 403, body: { error: "not a member" } }));
  const r = await askBrain(env, db, "smith accounting spec site", { fetchFn: s.fn });
  assert.equal(r.answered, true);
  assert.equal(s.crmSent.length, 1);
  assert.equal(s.crmSent[0].url, CRM + "/api/admin/built-sites");
  const first = s.claudeSent[1].messages.at(-1).content[0], second = s.claudeSent[2].messages.at(-1).content[0];
  assert.equal(first.is_error, true); assert.match(first.content, /403/);
  assert.equal(second.is_error, true); assert.match(second.content, /no such tool/);
});

test("Claude gets at most four rounds of reads, then must answer", async () => {
  const { env, db } = await fresh(); keys(env);
  const many = Array.from({ length: 10 }, () => ({ name: "crm_find_firms", input: { q: "smith" } }));
  const s = stage(many, "never reached");
  const r = await askBrain(env, db, "smith accounting spec site", { fetchFn: s.fn });
  assert.ok(s.crmSent.length <= 4, `read the CRM ${s.crmSent.length} times`);
  assert.equal(r.answered, false);
});

test("P223b: proposals are read from the CRM's proposals list, for one business when a domain is given", async () => {
  const { env, db } = await fresh(); keys(env);
  const s = stage([{ name: "crm_proposals", input: { domain: "SmithCPA.com" } }, { name: "crm_proposals", input: {} }], "Proposal 12 was opened Tuesday [crm smithcpa.com].",
    () => ({ status: 200, body: { proposals: [{ id: 12, status: "opened" }] } }));
  const r = await askBrain(env, db, "did smith accounting open their proposal", { fetchFn: s.fn });
  assert.equal(r.answered, true);
  assert.deepEqual(s.crmSent.map((c) => c.url), [CRM + "/api/admin/proposals?domain=smithcpa.com", CRM + "/api/admin/proposals"]);
  assert.ok(s.crmSent.every((c) => c.init.method === "GET"));
});

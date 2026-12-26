// P228 (card 4ddf236f): on 13 Dec Sam asked the chat which proposals were signed, and it could not see that Quiet
// Sent signed HSHS-2026-001, because that is an agreement and the chat had no way to read agreements. The CRM now
// lets its readonly key list agreements (Host-CRM, PR 2609). The chat gets a crm_agreements tool for that list, whole,
// each agreement cut to the fields that say where it stands.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { askBrain } from "../src/askbrain.js";
import { world } from "./helpers/d1.mjs";

const me = { name: "sam", kind: "person" };
const CRM = "https://crm.example";
const keys = (env) => Object.assign(env, { ANTHROPIC_API_KEY: "k", CRM_ORIGIN: CRM, CRM_ACCESS_CLIENT_ID: "id.access", CRM_ACCESS_CLIENT_SECRET: "shh" });

function stage(crmBody, input = {}) {
  let turn = 0;
  const handed = [], urls = [], tools = [];
  const fetchFn = async (url, init = {}) => {
    if (String(url).startsWith(CRM)) { urls.push(String(url)); return new Response(JSON.stringify(crmBody), { status: 200, headers: { "content-type": "application/json" } }); }
    turn++;
    const req = JSON.parse(init.body);
    if (turn === 1) tools.push(...(req.tools || []).map((t) => t.name));
    if (turn === 2) { const m = req.messages[req.messages.length - 1]; for (const b of m.content) if (b.type === "tool_result") handed.push(String(b.content)); }
    const body = turn === 1 ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu1", name: "crm_agreements", input }] }
      : { stop_reason: "end_turn", content: [{ type: "text", text: "Answer." }] };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { fetchFn, handed, urls, tools };
}

async function fresh() {
  const { env } = world();
  const db = tenantDb(env.DB, "northwind");
  await createCard(db, me, { title: "Proposal for Smith Accounting", lane: "backlog" });
  keys(env);
  return { env, db };
}

const agreement = (id) => ({
  id, domain: `firm${id}.com`, business_name: `Firm Number ${id} Garden Design and Supply LLC`, number: `F${id}-2026-001`,
  template_title: "Basic Care monthly support", order_kind: "new", status: id === 7 ? "signed" : "sent", status_label: id === 7 ? "Signed" : "Sent",
  created_at: "2026-11-17 14:00:00", sent_at: "2026-11-17 15:00:00", viewed_at: "2026-11-18 10:00:00",
  signed_at: id === 7 ? "2026-12-01 09:00:00" : null, signed_by: id === 7 ? "Robin" : null, expires_at: "2026-12-17 15:00:00",
  voided_at: null, totals: { one_time_net: 500, monthly: 165, yearly: null }, billing_state: id === 7 ? "awaiting" : null,
  lines: Array.from({ length: 30 }, (_, i) => ({ name: `Line ${i} with a long description of the work`, price: 10 * i })),
});

test("the chat can list agreements, and asks the CRM's agreements list", async () => {
  const { env, db } = await fresh();
  const { fetchFn, urls, tools } = stage({ agreements: [agreement(7)] }, { domain: "Firm7.com" });
  const r = await askBrain(env, db, "smith accounting proposal", { fetchFn });
  assert.ok(tools.includes("crm_agreements"));
  assert.deepEqual(urls, [CRM + "/api/admin/agreements?domain=firm7.com"]);
  assert.deepEqual(r.crm.read, ["crm_agreements"]);
});

test("every agreement reaches Claude with its number, status and signature", async () => {
  const { env, db } = await fresh();
  const { fetchFn, handed } = stage({ agreements: Array.from({ length: 40 }, (_, i) => agreement(40 - i)) });
  await askBrain(env, db, "smith accounting proposal", { fetchFn });
  const out = JSON.parse(handed[0]);
  assert.equal(out.agreements.length, 40);
  const a = out.agreements.find((x) => x.number === "F7-2026-001");
  assert.equal(a.status, "signed");
  assert.equal(a.signed_by, "Robin");
  assert.equal(a.totals.monthly, 165);
  assert.equal(a.lines, undefined);
});

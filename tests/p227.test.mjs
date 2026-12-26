// P227 (card 4ddf236f): on 13 Dec the chat read the CRM's proposal list but said "the list I got back stopped
// partway": it saw 22 of the 36 proposals and none of 1 to 4 or 7 to 11. The general trim kept 25 items of any list
// and 8000 characters in all, and each proposal row carries its business name, dates and counts. Now the proposal
// list is kept whole, each row to the fields that say where it stands, and a business's own proposals drop the
// form's price guide (defaults), which filled the room before the proposals did.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { askBrain } from "../src/askbrain.js";
import { world } from "./helpers/d1.mjs";

const me = { name: "sam", kind: "person" };
const CRM = "https://crm.example";
const keys = (env) => Object.assign(env, { ANTHROPIC_API_KEY: "k", CRM_ORIGIN: CRM, CRM_ACCESS_CLIENT_ID: "id.access", CRM_ACCESS_CLIENT_SECRET: "shh" });

// Claude asks for the tool once, then answers; the tool result it was handed is kept.
function stage(crmBody, input = {}) {
  let turn = 0;
  const handed = [];
  const fetchFn = async (url, init = {}) => {
    if (String(url).startsWith(CRM)) return new Response(JSON.stringify(crmBody), { status: 200, headers: { "content-type": "application/json" } });
    turn++;
    if (turn === 2) {
      const msgs = JSON.parse(init.body).messages;
      for (const b of msgs[msgs.length - 1].content) if (b.type === "tool_result") handed.push(String(b.content));
    }
    const body = turn === 1 ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu1", name: "crm_proposals", input }] }
      : { stop_reason: "end_turn", content: [{ type: "text", text: "Answer." }] };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { fetchFn, handed };
}

async function fresh() {
  const { env } = world();
  const db = tenantDb(env.DB, "northwind");
  await createCard(db, me, { title: "Proposal for Smith Accounting", lane: "backlog" });
  keys(env);
  return { env, db };
}

const row = (id) => ({
  id, domain: `firm${id}.com`, title: `Website and care plan for Firm Number ${id}`, status: id % 3 ? "draft" : "submitted",
  created_at: "2026-12-10 14:00:00", sent_at: id % 3 ? null : "2026-12-10 15:00:00", submitted_at: id % 3 ? null : "2026-12-11 09:00:00",
  syncro_estimate_id: null, business_name: `Firm Number ${id} Accounting and Tax LLC`, opened_first: id % 3 ? null : "2026-12-10 16:00:00",
  opened_last: id % 3 ? null : "2026-12-11 08:59:00", visits: id % 3 ? 0 : 4, unread: 0, mailed_at: null, replied_by_email_at: null,
  last_activity: "2026-12-11 09:00:00",
});

test("the whole proposal list reaches Claude, every proposal named", async () => {
  const { env, db } = await fresh();
  const proposals = Array.from({ length: 40 }, (_, i) => row(40 - i));
  const { fetchFn, handed } = stage({ proposals });
  await askBrain(env, db, "smith accounting proposal", { fetchFn });
  assert.equal(handed.length, 1);
  const out = JSON.parse(handed[0]);
  assert.equal(out.proposals.length, 40);
  for (let id = 1; id <= 40; id++) assert.ok(out.proposals.some((p) => p.id === id && p.business_name), `proposal ${id} is missing`);
  assert.equal(out.proposals.find((p) => p.id === 3).submitted_at, "2026-12-11 09:00:00");
});

test("a business's proposals leave out the form's price guide", async () => {
  const { env, db } = await fresh();
  const guide = Array.from({ length: 300 }, (_, i) => ({ id: `g${i}`, name: `Guide item number ${i} with a long name`, price: 100 + i }));
  const body = { proposals: [{ ...row(15), items: [{ name: "Website", price: 999 }] }], defaults: { guide, items: guide } };
  const { fetchFn, handed } = stage(body, { domain: "firm15.com" });
  await askBrain(env, db, "smith accounting proposal", { fetchFn });
  const out = JSON.parse(handed[0]);
  assert.equal(out.defaults, undefined);
  assert.equal(out.proposals[0].id, 15);
  assert.equal(out.proposals[0].items[0].name, "Website");
});

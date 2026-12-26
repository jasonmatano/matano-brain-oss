// P230 (card 2216c728): Ask the Brain reads Syncro, read only. Sam, 11 Dec: "Then Syncro, read only (tickets,
// customers, invoices), with its own read-only API key. Each answer says which system it came from." With
// SYNCRO_ORIGIN and SYNCRO_API_TOKEN set, Claude can find a customer, read its tickets and one ticket with its
// comments, and its invoices. The Brain only sends GET, to fixed paths, with the key in a header and never in the URL.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { askBrain } from "../src/askbrain.js";
import { world } from "./helpers/d1.mjs";

const me = { name: "sam", kind: "person" };
const SYNCRO = "https://shop.syncro.example";
const keys = (env) => Object.assign(env, { ANTHROPIC_API_KEY: "k", SYNCRO_ORIGIN: SYNCRO, SYNCRO_API_TOKEN: "tok123" });

function stage(toolCalls, final, syncro = () => ({ status: 200, body: { ok: true } })) {
  const claudeSent = [], sent = [];
  let turn = 0;
  const fn = async (url, init = {}) => {
    if (String(url).startsWith(SYNCRO)) {
      sent.push({ url: String(url), init });
      const r = syncro(String(url));
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
    }
    claudeSent.push(JSON.parse(init.body));
    const t = toolCalls[turn++];
    const body = t ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu" + turn, name: t.name, input: t.input }] }
      : { stop_reason: "end_turn", content: [{ type: "text", text: final }] };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { fn, claudeSent, sent };
}

async function fresh() {
  const { env } = world();
  const db = tenantDb(env.DB, "northwind");
  await createCard(db, me, { title: "Printer at Smith Accounting", lane: "backlog" });
  return { env, db };
}

test("with the Syncro key set, Claude reads customers, tickets and invoices with GET, the key in a header only", async () => {
  const { env, db } = await fresh(); keys(env);
  const s = stage([
    { name: "syncro_find_customers", input: { q: "Smith Accounting" } },
    { name: "syncro_tickets", input: { customer_id: 42 } },
    { name: "syncro_ticket", input: { id: 9001 } },
    { name: "syncro_invoices", input: { customer_id: "42", unpaid: true } },
  ], "Smith Accounting has one open ticket, 1234, about the printer [syncro ticket 1234].",
  () => ({ status: 200, body: { customers: [{ id: 42, business_name: "Smith Accounting" }] } }));
  const r = await askBrain(env, db, "does smith accounting have open tickets", { fetchFn: s.fn });
  assert.equal(r.answered, true);
  assert.match(r.answer, /\(Syncro: ticket 1234\)/);
  assert.doesNotMatch(r.answer, /\[syncro/);
  assert.deepEqual(s.claudeSent[0].tools.map((t) => t.name), ["syncro_find_customers", "syncro_customer", "syncro_tickets", "syncro_ticket", "syncro_invoices"]);
  assert.match(s.claudeSent[0].system, /Syncro/);
  assert.deepEqual(s.sent.map((c) => c.url), [
    SYNCRO + "/api/v1/customers?query=Smith+Accounting",
    SYNCRO + "/api/v1/tickets?customer_id=42&status=Not+Closed",
    SYNCRO + "/api/v1/tickets/9001",
    SYNCRO + "/api/v1/invoices?customer_id=42&unpaid=true",
  ]);
  for (const c of s.sent) {
    assert.equal(c.init.method, "GET");
    assert.equal(c.init.body, undefined);
    assert.equal(c.init.headers.Authorization, "Bearer tok123");
    assert.doesNotMatch(c.url, /tok123/);
  }
  assert.deepEqual(r.syncro, { on: true, read: ["syncro_find_customers", "syncro_tickets", "syncro_ticket", "syncro_invoices"], refused: [] });
});

test("a Syncro id that is not a whole number is refused before anything is sent", async () => {
  const { env, db } = await fresh(); keys(env);
  const s = stage([{ name: "syncro_ticket", input: { id: "9001/../../customers" } }, { name: "syncro_customer", input: { id: "" } }], "Could not look.");
  await askBrain(env, db, "smith accounting ticket", { fetchFn: s.fn });
  assert.equal(s.sent.length, 0);
  const first = s.claudeSent[1].messages.at(-1).content[0];
  assert.equal(first.is_error, true);
});

test("without the Syncro key there are no Syncro tools and Syncro is never called", async () => {
  const { env, db } = await fresh(); env.ANTHROPIC_API_KEY = "k"; env.SYNCRO_ORIGIN = SYNCRO;
  const s = stage([], "On the board only [card 00000000].");
  const r = await askBrain(env, db, "smith accounting printer", { fetchFn: s.fn });
  assert.equal(s.claudeSent[0].tools, undefined);
  assert.equal(s.sent.length, 0);
  assert.deepEqual(r.syncro, { on: false, read: [], refused: [] });
});

test("with both the CRM and Syncro on, Claude gets both sets of tools", async () => {
  const { env, db } = await fresh(); keys(env);
  Object.assign(env, { CRM_ORIGIN: "https://crm.example", CRM_ACCESS_CLIENT_ID: "a", CRM_ACCESS_CLIENT_SECRET: "b" });
  const s = stage([], "Nothing.");
  await askBrain(env, db, "smith accounting printer", { fetchFn: s.fn });
  const names = s.claudeSent[0].tools.map((t) => t.name);
  assert.ok(names.includes("crm_firm") && names.includes("syncro_ticket"));
});

test("a Syncro refusal goes back to Claude as an error, and is named in the answer's syncro", async () => {
  const { env, db } = await fresh(); keys(env);
  const s = stage([{ name: "syncro_invoices", input: {} }], "Syncro did not answer.", () => ({ status: 401, body: { error: "bad key" } }));
  const r = await askBrain(env, db, "smith accounting invoices", { fetchFn: s.fn });
  const back = s.claudeSent[1].messages.at(-1).content[0];
  assert.equal(back.is_error, true); assert.match(back.content, /401/);
  assert.deepEqual(r.syncro.refused, ["syncro_invoices 401"]);
});

test("a long ticket is cut down, and the newest comments are what is kept", async () => {
  const { env, db } = await fresh(); keys(env);
  const comments = Array.from({ length: 60 }, (_, i) => ({ id: i, created_at: `2026-12-01T${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:00Z`, subject: "Update", body: `comment ${i} ` + "x".repeat(600), tech: "Sam" }));
  const s = stage([{ name: "syncro_ticket", input: { id: 7 } }], "Done.",
    () => ({ status: 200, body: { ticket: { id: 7, number: 1234, subject: "Printer", status: "In Progress", customer_business_then_name: "Smith Accounting", comments } } }));
  await askBrain(env, db, "smith accounting ticket", { fetchFn: s.fn });
  const back = s.claudeSent[1].messages.at(-1).content[0].content;
  assert.ok(back.length < 12000, `ticket result was ${back.length} long`);
  assert.match(back, /comment 59 /);
  assert.match(back, /"number":1234/);
});

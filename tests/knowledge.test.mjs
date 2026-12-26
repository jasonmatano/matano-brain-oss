// P14: what the workspace knows. It is searchable, an answered decision lands
// in it without anybody copying it, every assistant starts a session with the
// standing preferences and rules, and only a person retires an entry.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { createCard } from "../src/cards.js";
import { remember, recall, retire, knowledgeMarkdown } from "../src/knowledge.js";
import { askPerson, answerAsk } from "../src/asks.js";
import { putAgent, checkIn } from "../src/work.js";
import { mcp } from "../src/mcp.js";
import { world } from "./helpers/d1.mjs";

const fresh = () => { const { d, env } = world(); return { d, env, db: tenantDb(env.DB, "northwind"), other: tenantDb(env.DB, "acme") }; };
const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
const decision = { kind: "decision", text: "Should the proposal search also show products from Syncro?", then: "The CRM engineer wires the search to one source or two.", because: "One source keeps every proposal price coming from the price guide.",
  options: [{ label: "No, price guide only", means: "Search shows only items in the price guide." }, { label: "Yes, include Syncro", means: "Search also shows the product list from Syncro." }] };

test("an entry is one kind, long enough to mean something, and found by every word of a search", async () => {
  const { db, other } = fresh();
  await assert.rejects(remember(db, person, { kind: "hunch", text: "Something or other" }), is(400, /kind/));
  await assert.rejects(remember(db, person, { kind: "rule", text: "ok" }), is(400, /too short/));
  await assert.rejects(remember(db, person, { kind: "answer", text: "Price guide only." }), is(400, /question is needed/));
  await assert.rejects(remember(db, person, { kind: "rule", text: "A rule that is fine", color: "x" }), is(400, /not a knowledge field/));
  const a = await remember(db, person, { kind: "preference", text: "Questions come as clickable choices with the recommended answer first." });
  await remember(db, bot, { kind: "fact", text: "Proposals for dental practices use the Northwind Digital catalog.", topic: "Northwind Digital" });
  await remember(db, person, { kind: "rule", text: "100% of client email goes out from Sam, never from Syncro." });
  assert.deepEqual([a.kind, a.created_by, a.created_by_kind], ["preference", "sam", "person"]);
  const find = async (f) => (await recall(db, f)).map((k) => k.text.slice(0, 20));
  assert.deepEqual(await find({ q: "clickable recommended" }), ["Questions come as cl"]);
  assert.deepEqual(await find({ q: "clickable syncro" }), [], "a search matched an entry holding only one of its words");
  assert.deepEqual(await find({ q: "dental" }), ["Proposals for dental"]);
  assert.deepEqual(await find({ q: "Northwind Digital" }), ["Proposals for dental"], "the topic is not searched");
  assert.deepEqual(await find({ q: "100%" }), ["100% of client email"]);
  assert.deepEqual(await find({ q: "%" }), ["100% of client email"], "a bare % matched everything");
  assert.deepEqual(await find({ kind: "fact" }), ["Proposals for dental"]);
  assert.equal((await recall(db, {})).length, 3);
  assert.deepEqual(await recall(other, {}), [], "one workspace's knowledge reached another");
  await assert.rejects(recall(db, { kind: "hunch" }), is(400));
});

test("only a person retires an entry; it leaves what is recalled and stays on record", async () => {
  const { d, db, other } = fresh();
  const k = await remember(db, bot, { kind: "rule", text: "Never deploy on a Friday afternoon." });
  await assert.rejects(retire(db, bot, k.id), is(403, /only a person/));
  await assert.rejects(retire(other, person, k.id), is(404));
  await retire(db, person, k.id);
  await assert.rejects(retire(db, person, k.id), is(409));
  assert.deepEqual(await recall(db, {}), []);
  assert.deepEqual((await recall(db, { retired: true })).map((x) => [x.id, !!x.retired_at]), [[k.id, true]]);
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM knowledge").get().n, 1, "a retired entry was deleted");
  assert.deepEqual(d.prepare("SELECT state FROM events WHERE subject = ?").all(`knowledge:${k.id}`).map((r) => r.state), ["done", "done"]);
});

test("a decision answered in the queue is remembered with its source; an approval or an action is not", async () => {
  const { db } = fresh();
  const c = await createCard(db, person, { title: "Price guide", owner: "CRM engineer" });
  const { asks: [q, ok] } = await askPerson(db, bot, c.id, [decision, { kind: "approval", text: "Approve CRM release 1710 to production", then: "The engineer merges it.", how: "It ships the funnel and four finished features. No prices change." }]);
  await answerAsk(db, person, q.id, { choice: 0, note: "For now." });
  await answerAsk(db, person, ok.id, { approve: true });
  const known = await recall(db, {});
  assert.deepEqual(known.map((k) => [k.kind, k.question, k.text, k.source_card_id, k.created_by]), [["answer", decision.text, "No, price guide only. Search shows only items in the price guide. Note: For now.", c.id, "sam"]]);
  // The next assistant asking the same thing is shown that it is already answered.
  const again = await askPerson(db, bot, (await createCard(db, person, { title: "Quotes" })).id, [{ ...decision, text: "Should the proposal search show Syncro products too?" }]);
  assert.deepEqual(again.already_known.map((k) => k.question), [decision.text]);
  assert.match(again.note, /withdraw the ask/);
  const fresh2 = await askPerson(db, bot, (await createCard(db, person, { title: "Other" })).id, [{ ...decision, text: "Which color should the Gallery Site partner badge be?" }]);
  assert.equal(fresh2.already_known, undefined, "unrelated knowledge was offered as an answer");
});

test("check_in hands every agent the standing preferences and rules, and recall and remember work over MCP", async () => {
  const { db } = fresh();
  await putAgent(db, person, { name: "Codex Ads", provider: "codex", roles: ["Marketing"] });
  await remember(db, person, { kind: "preference", text: "Keep work moving: decide on the recommended option and act." });
  await remember(db, person, { kind: "fact", text: "The price guide lives in the pricing module." });
  const r = await checkIn(db, bot, "Codex Ads");
  assert.deepEqual(r.standing.map((s) => [s.kind, s.text]), [["preference", "Keep work moving: decide on the recommended option and act."]]);
  const who = { tenant: "northwind", actor: "sam via Claude" };
  const call = async (name, args) => (await mcp(db, who, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).result;
  const made = JSON.parse((await call("remember", { kind: "rule", text: "Client notifications from Syncro stay off.", topic: "Syncro" })).content[0].text);
  assert.deepEqual([made.created_by, made.created_by_kind], ["sam via Claude", "assistant"]);
  assert.deepEqual(JSON.parse((await call("recall", { q: "syncro notifications" })).content[0].text).map((k) => k.id), [made.id]);
  assert.match(await knowledgeMarkdown(db), /## Rules\n\n- Client notifications from Syncro stay off\. \(Syncro\)/);
});

test("over HTTP: anyone signed in reads and adds, an assistant cannot retire, and the page has its own address", async () => {
  const { env } = fresh();
  const call = (path, { method = "GET", body, role = "owner" } = {}) => respond(new Request(`https://brain.test${path}`, {
    method, headers: { "content-type": "application/json", "x-brain-tenant": "northwind", "x-brain-actor": "sam", "x-brain-role": role },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env);
  const { entry } = await (await call("/api/knowledge", { method: "POST", role: "assistant", body: { kind: "fact", text: "Staging deploys on every merge." } })).json();
  assert.equal((await (await call("/api/knowledge?q=staging", { role: "member" })).json()).knowledge.length, 1);
  assert.equal((await call(`/api/knowledge/${entry.id}/retire`, { method: "POST", role: "assistant", body: {} })).status, 403);
  assert.equal((await call(`/api/knowledge/${entry.id}/retire`, { method: "POST", role: "member", body: {} })).status, 200);
  assert.match(await (await call("/api/knowledge.md")).text(), /^# What we know/);
  assert.match(await (await call("/knowledge")).text(), /<script src="\/board\.js"><\/script>/);
  assert.match(await (await call("/clients")).text(), /<script src="\/board\.js"><\/script>/);
});

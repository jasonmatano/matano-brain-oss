// An assistant opens a draft project over MCP, then proposes its plan; only a person approves it (card 9f802d18).
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { mcp } from "../src/mcp.js";
import { getProject, approveProject } from "../src/work.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const call = async (db, name, args) => {
  const r = await mcp(db, { tenant: "northwind", actor: "sam via Claude" }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  return { error: r.result.isError ? r.result.content[0].text : null, out: r.result.isError ? null : JSON.parse(r.result.content[0].text) };
};

test("create_project opens a draft an assistant can plan, and the plan still waits for a person", async () => {
  const { d, env } = world(); seedAgents(d, ["Builder"]);
  const db = tenantDb(env.DB, "northwind");
  const made = await call(db, "create_project", { agent: "Builder", title: "Brain role views", brief: "Sam: \"This should proceed\".", priority: "normal" });
  assert.equal(made.error, null);
  assert.equal(made.out.status, "draft");
  assert.equal(made.out.title, "Brain role views");
  const ev = d.prepare("SELECT actor_kind, agent, state FROM events WHERE kind = 'project' ORDER BY id DESC LIMIT 1").get();
  assert.deepEqual({ ...ev }, { actor_kind: "assistant", agent: "Builder", state: "done" });
  const plan = await call(db, "propose_plan", { agent: "Builder", id: made.out.id, if_version: made.out.version, cards: [{ title: "Role views page", role: "Engineer", action: "Build it" }] });
  assert.equal(plan.error, null);
  assert.equal(plan.out.status, "proposed");
  await assert.rejects(approveProject(db, { name: "sam via Claude", kind: "assistant" }, made.out.id, plan.out.version), (e) => e.status === 403);
  assert.equal((await getProject(db, made.out.id)).status, "proposed");
  // A project starts as a draft, and a title is needed.
  assert.match((await call(db, "create_project", { title: "x", status: "active" })).error, /starts as a draft|not a project field/);
  assert.match((await call(db, "create_project", { brief: "no title" })).error, /title/);
});

test("create_card takes agent, the way every other write does, and records it on the event", async () => {
  const { d, env } = world(); seedAgents(d, ["Builder"]);
  const db = tenantDb(env.DB, "northwind");
  const made = await call(db, "create_card", { agent: "Builder", title: "Filed by Builder", lane: "queued" });
  assert.equal(made.error, null, made.error);
  assert.equal(made.out.title, "Filed by Builder");
  const ev = d.prepare("SELECT agent, state FROM events WHERE kind = 'create' AND card_id = ?").get(made.out.id);
  assert.deepEqual({ ...ev }, { agent: "Builder", state: "done" });
});

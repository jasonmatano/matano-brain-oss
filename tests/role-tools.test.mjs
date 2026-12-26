// Sessions keep roles current themselves (card d5480341): add_roles and set_agent_roles over MCP, each recorded.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { mcp } from "../src/mcp.js";
import { getSettings, listAgents } from "../src/work.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const call = async (db, name, args) => {
  const r = await mcp(db, { tenant: "northwind", actor: "sam via Claude" }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  return r.result.isError ? { error: r.result.content[0].text } : { out: JSON.parse(r.result.content[0].text) };
};

test("an assistant adds roles to the workspace (never removes one) and sets an agent's roles, and each change is recorded", async () => {
  const { d, env } = world(); seedAgents(d, ["Builder", "Grok Bot"]);
  const db = tenantDb(env.DB, "northwind");
  const before = (await getSettings(db)).roles;
  assert.equal((await call(db, "add_roles", { agent: "Builder", roles: ["Lead discovery", "Social media", "marketing"] })).error, undefined);
  const after = (await getSettings(db)).roles;
  assert.deepEqual(after, [...before, "Lead discovery", "Social media"], "a role was removed, or Marketing was added twice in another case");
  // Adding what is there changes nothing and records nothing.
  const n = d.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'setting'").get().n;
  await call(db, "add_roles", { agent: "Builder", roles: ["Lead discovery"] });
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'setting'").get().n, n);

  const set = await call(db, "set_agent_roles", { agent: "Builder", name: "Grok Bot", roles: ["Lead discovery", "Marketing", "Social media"] });
  assert.deepEqual(set.out.roles, ["Lead discovery", "Marketing", "Social media"]);
  assert.deepEqual((await listAgents(db)).find((a) => a.name === "Grok Bot").roles, ["Lead discovery", "Marketing", "Social media"]);
  const ev = d.prepare("SELECT subject, agent, actor_kind, state, changes_json FROM events WHERE kind = 'agent' ORDER BY id DESC LIMIT 1").get();
  assert.deepEqual([ev.subject, ev.agent, ev.actor_kind, ev.state], ["agent:Grok Bot", "Builder", "assistant", "done"]);
  assert.deepEqual(JSON.parse(ev.changes_json).roles, [[], ["Lead discovery", "Marketing", "Social media"]], "the old list is not recorded");

  assert.match((await call(db, "set_agent_roles", { agent: "Builder", name: "Grok Bot", roles: ["Astrology"] })).error, /not a role in this workspace: Astrology/);
  assert.match((await call(db, "set_agent_roles", { agent: "Builder", name: "Nobody", roles: [] })).error, /no agent named Nobody/);
  assert.match((await call(db, "add_roles", { agent: "Builder", roles: [] })).error, /1 to 10/);
});

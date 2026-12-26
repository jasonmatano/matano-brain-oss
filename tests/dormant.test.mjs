// Dormant and retired agents (approved 18 Nov 2026; card work only since 19 Nov, card 02715d38). An agent that has
// written on no card for 24 hours (counted from when it registered if it never has), with no open card, no open ask and
// no unread line to it, is dormant and left out of list_agents and the
// Agents page by default. Dormant for thirty days it is retired (removed_at), and nothing is deleted. Writing on a
// card, registering, being given a card or being sent a line brings it back at once; checking in alone does not. One sweep a day, on the watcher's clock
// (any poll that finds the last sweep, kept in settings, over 24 hours old).
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { createCard, updateCard, addNote } from "../src/cards.js";
import { askPerson } from "../src/asks.js";
import { listAgents, checkIn, registerAgent, putAgent, removeAgent, sweepDormant, dailySweep, dormantAgents, getSettings, UNREAD_DAYS, SWEEP_HOURS, DORMANT_HOURS, RETIRE_DAYS } from "../src/work.js";
import { mcp } from "../src/mcp.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
const H = 3600000, D = 24 * H;
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };

function fresh() {
  const { d, env } = world();
  // Each agent: a name and minutes since it registered (null: just now). It has written on no card, so that is its
  // idle clock. Every one but a null one checked in a minute ago, which must not count as work.
  const put = (name, madeMinutesAgo = null) => d.prepare(`INSERT INTO agents (tenant_id, id, name, provider, roles_json, created_at, last_seen_at) VALUES ('northwind', ?, ?, 'claude', '[]', datetime('now', '-${madeMinutesAgo || 0} minutes'), ${madeMinutesAgo === null ? "NULL" : "datetime('now', '-1 minutes')"})`).run("a-" + name, name);
  return { d, env, put, db: tenantDb(env.DB, "northwind") };
}
const row = (d, name) => ({ ...d.prepare("SELECT name, dormant_at, removed_at FROM agents WHERE name = ?").get(name) });
const names = async (db, o) => (await listAgents(db, o)).map((a) => a.name);
const agentEvents = (d, name) => d.prepare("SELECT actor, state, changes_json FROM events WHERE kind = 'agent' AND subject = ? ORDER BY id").all("agent:" + name).map((e) => ({ actor: e.actor, state: e.state, ...JSON.parse(e.changes_json) }));

test("the thresholds are the approved ones: 24 hours without card work, thirty days to retire", () => {
  assert.deepEqual([DORMANT_HOURS, RETIRE_DAYS], [24, 30]);
});

test("only card work keeps an agent awake: checking in all day does not, a card write 23 hours ago does, a held card always does", async () => {
  const { d, db, put } = fresh();
  for (const n of ["Chatty", "Wrote", "Holder", "Fresh"]) put(n, 3 * 24 * 60);
  put("New", 60);
  // Chatty checks in every 20 minutes and writes nothing: its last check-in is a minute ago.
  for (let i = 0; i < 3; i++) await checkIn(db, bot, "Chatty");
  // Wrote wrote on a card 23 hours ago; Fresh an hour ago. Holder holds an open card it has not touched in days.
  const card = await createCard(db, person, { title: "Shared", lane: "queued" });
  await addNote(db, { ...bot, agent: "Wrote" }, card.id, "Started on it");
  await addNote(db, { ...bot, agent: "Fresh" }, card.id, "Picked it up");
  d.prepare("UPDATE events SET at = datetime('now', '-23 hours') WHERE agent = 'Wrote'").run();
  d.prepare("UPDATE events SET at = datetime('now', '-1 hours') WHERE agent = 'Fresh'").run();
  await createCard(db, person, { title: "Held", owner: "Holder", lane: "queued", action: "Do it" });
  d.prepare("UPDATE agents SET dormant_at = NULL").run();
  const swept = await sweepDormant(db);
  assert.deepEqual(swept.dormant, ["Chatty"], "check-ins counted as work, or a recent card write did not");
  // Registered an hour ago and nothing yet: it has a day to start.
  assert.equal(row(d, "New").dormant_at, null);
  assert.deepEqual((await sweepDormant(db, Date.now() + 2 * H)).dormant, ["Wrote"], "25 hours after its last write, Wrote is dormant");
  assert.deepEqual((await sweepDormant(db, Date.now() + 2 * D)).dormant.sort(), ["Fresh", "New"]);
  assert.equal(row(d, "Holder").dormant_at, null, "an agent holding an open card went dormant");
  assert.deepEqual(await names(db), ["Holder"], "dormant agents are left out of list_agents by default");
  const all = await listAgents(db, { includeDormant: true });
  assert.ok(all.filter((a) => a.dormant).every((a) => a.dormant_since));
  assert.ok(row(d, "Chatty").dormant_at && !row(d, "Chatty").removed_at, "dormant is not removed");
  const ev = agentEvents(d, "Chatty").filter((e) => e.dormant);
  assert.deepEqual(ev.map((e) => [e.actor, e.state, e.last_card_write]), [["Brain", "done", null]], "the change is an event about agent:Chatty");
  assert.equal(agentEvents(d, "Wrote").find((e) => e.dormant).last_card_write.slice(0, 10), new Date(Date.now() - 23 * H).toISOString().slice(0, 10));
});

test("list_agents over MCP and /api/agents take include_dormant", async () => {
  const { db, env, put } = fresh();
  put("Here", 5); put("Gone", 10 * 24 * 60);
  await sweepDormant(db);
  const call = async (args) => (await mcp(db, { actor: "sam via Claude", role: "assistant" }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_agents", arguments: args } })).result;
  const listed = (r) => JSON.parse(r.content[0].text).map((a) => a.name);
  assert.deepEqual(listed(await call({})), ["Here"]);
  assert.deepEqual(listed(await call({ include_dormant: true })), ["Gone", "Here"]);
  const head = { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com", "x-brain-role": "owner" } };
  const http = async (q) => (await (await respond(new Request("https://brain.test/api/agents" + q, head), env)).json()).agents;
  assert.deepEqual((await http("")).map((a) => a.name), ["Here"]);
  assert.deepEqual((await http("?include_dormant=1")).map((a) => [a.name, a.dormant]), [["Gone", true], ["Here", false]]);
});

test("an agent that owns an open card or has an open ask is never made dormant or retired", async () => {
  const { d, db, put } = fresh();
  const long = 10 * 24 * 60;
  for (const n of ["Holder", "Parker", "Asker", "Finished", "Writer"]) put(n, long);
  await createCard(db, bot, { title: "Open work", owner: "Holder", lane: "queued", action: "Do it" });
  await createCard(db, person, { title: "Parked is still open", owner: "Parker", lane: "parked", waiting: "the spring budget", review_on: "2027-03-01" });
  await createCard(db, person, { title: "All done", owner: "Finished", lane: "done", summary: "Shipped" });
  const asked = await createCard(db, person, { title: "Needs a yes", lane: "queued" });
  await askPerson(db, { ...bot, agent: "Asker" }, asked.id, [{ kind: "action", text: "Send the quote from your inbox", then: "It goes ahead.", how: "Open Outlook.\nSend it." }]);
  const swept = await sweepDormant(db, Date.now() + 40 * D);
  assert.deepEqual(swept.dormant.sort(), ["Finished", "Writer"], "only agents with nothing open went dormant");
  assert.deepEqual((await names(db)).sort(), ["Asker", "Holder", "Parker"]);
  // Thirty days later the busy ones are still not dormant, so never retired.
  const later = await sweepDormant(db, Date.now() + 80 * D);
  assert.deepEqual(later.retired.sort(), ["Finished", "Writer"]);
  for (const n of ["Holder", "Parker", "Asker"]) assert.deepEqual([row(d, n).dormant_at, row(d, n).removed_at], [null, null], n);
});

test("an unread line to an agent keeps it awake only while the line is under three days old", async () => {
  // Brain-Build, quiet since 13 Nov, never went dormant: the Brain's own hand-over notes to it were unread for good.
  const { d, db, put } = fresh();
  assert.equal(UNREAD_DAYS, 3);
  const long = 10 * 24 * 60;
  put("Stale", long); put("Fresh", long);
  // Neither has checked in since the lines below were written, so both lines are unread.
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-10 days')").run();
  const card = await createCard(db, person, { title: "Hand-over", lane: "queued" });
  await addNote(db, bot, card.id, "Stale, this was yours", { to: "Stale" });
  await addNote(db, bot, card.id, "Fresh, this is yours", { to: "Fresh" });
  // Both lines are after each agent's last check-in, so both are unread. One is four days old, one is from today.
  d.prepare("UPDATE card_log SET at = datetime('now', '-4 days') WHERE to_agent = 'Stale'").run();
  d.prepare("UPDATE card_log SET at = datetime('now', '-1 hours') WHERE to_agent = 'Fresh'").run();
  d.prepare("UPDATE agents SET dormant_at = NULL").run();
  const swept = await sweepDormant(db);
  assert.deepEqual(swept.dormant, ["Stale"], "a four day old unread line kept an agent awake, or a line from today did not");
  assert.equal(row(d, "Fresh").dormant_at, null);
  // Three days on, today's line is old too, and Fresh goes the same way.
  assert.deepEqual((await sweepDormant(db, Date.now() + 3 * D + H)).dormant, ["Fresh"]);
});

test("the watcher's poll names the dormant and retired agents it may park, never one that holds a card or an ask", async () => {
  const { d, db, env, put } = fresh();
  const long = 40 * 24 * 60;
  for (const n of ["Asleep", "Holder", "Asker", "Awake", "Removed"]) put(n, long);
  put("Here", 5);
  await sweepDormant(db);
  d.prepare("UPDATE agents SET removed_at = datetime('now'), dormant_at = NULL WHERE name = 'Removed'").run();
  // Cards and asks written straight into the table after the sweep, past every hook that would bring the agent back.
  d.prepare("INSERT INTO cards (tenant_id, id, title, lane, owner) VALUES ('northwind', 'c-held', 'Held', 'queued', 'Holder')").run();
  d.prepare("INSERT INTO cards (tenant_id, id, title, lane) VALUES ('northwind', 'c-ask', 'Needs a yes', 'needs')").run();
  d.prepare("INSERT INTO asks (tenant_id, id, card_id, kind, text, then_what, asked_by, agent) VALUES ('northwind', 'k1', 'c-ask', 'approval', 'Ship it', 'It ships', 'sam via Claude', 'Asker')").run();
  // Awake writes on a card, which brings it back; a check-in alone would not.
  await addNote(db, { ...bot, agent: "Awake" }, "c-held", "Looking at this");
  // Retired is still on it: its session should stay parked.
  d.prepare("UPDATE agents SET removed_at = datetime('now') WHERE name = 'Asleep'").run();
  assert.deepEqual(await dormantAgents(db), ["Asleep"]);
  d.prepare("INSERT INTO settings (tenant_id, key, value_json) VALUES ('northwind', 'dormant_sweep', json_quote(datetime('now', '-1 minutes')))").run();
  const r = await respond(new Request("https://brain.test/api/wake?agents=Asleep&instance=host:1", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "watcher", "x-brain-role": "assistant" } }), env);
  const body = await r.json();
  assert.deepEqual(body.dormant, ["Asleep"]);
  assert.ok(Array.isArray(body.agents) && body.unrouted, "the rest of the wake list is unchanged");
});

test("a dormant agent that comes to own an open card some other way is shown at once and brought back, not retired", async () => {
  const { d, db, put } = fresh();
  put("Sleepy", 10 * 24 * 60);
  await sweepDormant(db);
  assert.deepEqual(await names(db), []);
  // A card written straight into the table, past every hook: list_agents still never hides an agent holding it.
  d.prepare("INSERT INTO cards (tenant_id, id, title, lane, owner) VALUES ('northwind', 'c-raw', 'Imported', 'queued', 'Sleepy')").run();
  assert.deepEqual(await names(db), ["Sleepy"], "an agent that holds an open card is never hidden");
  const swept = await sweepDormant(db, Date.now() + 40 * D);
  assert.deepEqual([swept.back, swept.retired], [["Sleepy"], []]);
  assert.equal(row(d, "Sleepy").dormant_at, null);
  assert.equal(agentEvents(d, "Sleepy").at(-1).back, "open work");
});

test("a dormant agent with an open ask is never hidden, and the sweep brings it back", async () => {
  const { d, db, put } = fresh();
  put("Asked", 10 * 24 * 60);
  await sweepDormant(db);
  assert.deepEqual(await names(db), []);
  d.prepare("INSERT INTO cards (tenant_id, id, title, lane) VALUES ('northwind', 'c-ask', 'Needs a yes', 'needs')").run();
  d.prepare("INSERT INTO asks (tenant_id, id, card_id, kind, text, then_what, asked_by, agent) VALUES ('northwind', 'k1', 'c-ask', 'approval', 'Ship it', 'It ships', 'sam via Claude', 'Asked')").run();
  assert.deepEqual(await names(db), ["Asked"], "an agent with an open ask is never hidden");
  assert.deepEqual((await sweepDormant(db, Date.now() + 40 * D)).back, ["Asked"]);
});

test("dormant for thirty days is retired: removed_at set, the row and its history kept, and it behaves as removed", async () => {
  const { d, db, put } = fresh();
  put("Old", 10 * 24 * 60);
  const card = await createCard(db, person, { title: "History", owner: "Old", lane: "done", summary: "Done long ago" });
  await sweepDormant(db);
  assert.deepEqual((await sweepDormant(db, Date.now() + 29 * D)).retired, [], "twenty nine days is not thirty");
  assert.deepEqual((await sweepDormant(db, Date.now() + 31 * D)).retired, ["Old"]);
  const r = row(d, "Old");
  assert.ok(r.removed_at && r.dormant_at, "retired keeps dormant_at beside removed_at");
  assert.deepEqual(await names(db, { includeDormant: true }), [], "a retired agent is not listed, even with include_dormant");
  assert.equal(d.prepare("SELECT owner FROM cards WHERE id = ?").get(card.id).owner, "Old", "nothing deleted");
  assert.deepEqual(agentEvents(d, "Old").map((e) => (e.dormant ? "dormant" : e.retired ? "retired" : "?")), ["dormant", "retired"]);
  // A write that names a retired agent is refused, as for any removed one, until it registers again.
  const res = await mcp(db, { actor: "sam via Claude", role: "assistant" }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "add_log", arguments: { agent: "Old", id: card.id, text: "hi" } } });
  assert.match(JSON.stringify(res), /no agent named Old/);
});

async function asleep(fresh, how = "dormant") {
  const w = fresh();
  w.put("Back", 10 * 24 * 60);
  await sweepDormant(w.db);
  if (how === "retired") await sweepDormant(w.db, Date.now() + 31 * D);
  assert.ok(row(w.d, "Back").dormant_at);
  assert.equal(!!row(w.d, "Back").removed_at, how === "retired");
  return w;
}
const awake = (d) => { const r = row(d, "Back"); assert.deepEqual([r.dormant_at, r.removed_at], [null, null], "back at once"); };

for (const how of ["dormant", "retired"]) {
  if (how === "dormant") test("a dormant agent is not back when it only checks in, and is back at once when it writes on a card", async () => {
    const { d, db } = await asleep(fresh, how);
    const got = await checkIn(db, bot, "Back");
    assert.equal(got.agent.name, "Back");
    assert.ok(row(d, "Back").dormant_at, "a check-in alone brought it back");
    const card = await createCard(db, person, { title: "Something", lane: "queued" });
    await addNote(db, { ...bot, agent: "Back" }, card.id, "On it");
    awake(d);
    assert.deepEqual(await names(db), ["Back"]);
    assert.deepEqual(agentEvents(d, "Back").filter((e) => e.back).map((e) => [e.back, e.was, e.state]), [["card write", how, "done"]]);
  });

  test(`a ${how} agent is back at once when it registers again by its name`, async () => {
    const { d, db } = await asleep(fresh, how);
    const got = await registerAgent(db, bot, { name: "Back", provider: "claude", roles: ["Engineer"] });
    assert.ok(got.start_here);
    awake(d);
    assert.deepEqual(agentEvents(d, "Back").filter((e) => e.back).map((e) => e.back), ["register_agent"]);
  });

  test(`a ${how} agent is back at once when it is given a card, by a person or an assistant`, async () => {
    const { d, db } = await asleep(fresh, how);
    const card = await createCard(db, person, { title: "For Back", lane: "queued" });
    await updateCard(db, person, card.id, card.version, { owner: "Back" });
    awake(d);
    const w2 = await asleep(fresh, how);
    await createCard(w2.db, bot, { title: "Made for Back", owner: "Back", lane: "queued", action: "Start" });
    awake(w2.d);
    assert.deepEqual(agentEvents(w2.d, "Back").filter((e) => e.back).map((e) => [e.back, e.actor]), [["assigned", "sam via Claude"]]);
  });

  test(`a ${how} agent is back at once when it is sent a line`, async () => {
    const { d, db } = await asleep(fresh, how);
    const card = await createCard(db, person, { title: "A question", lane: "queued" });
    await addNote(db, bot, card.id, "Back, can you check this?", { to: "Back" });
    awake(d);
    const w2 = await asleep(fresh, how);
    const c2 = await createCard(w2.db, person, { title: "An instruction", lane: "queued" });
    await addNote(w2.db, person, c2.id, "Back, please take this", { kind: "instruction", to: "Back" });
    awake(w2.d);
  });
}

test("an agent an owner removed is not retired, and nothing brings it back on its own", async () => {
  const { d, db, put } = fresh();
  put("Removed", 10 * 24 * 60);
  await sweepDormant(db);
  await removeAgent(db, person, "a-Removed");
  assert.equal(row(d, "Removed").dormant_at, null, "an owner's removal is not retirement");
  await assert.rejects(registerAgent(db, bot, { name: "Removed", provider: "claude" }), is(409));
  await assert.rejects(checkIn(db, bot, "Removed"), is(404));
  const card = await createCard(db, person, { title: "x", lane: "queued" });
  await assert.rejects(addNote(db, bot, card.id, "hello", { to: "Removed" }), is(400, /no agent named Removed/));
  await assert.rejects(createCard(db, bot, { title: "y", owner: "Removed", lane: "queued", action: "Do" }), is(400, /owner must be/));
  assert.ok(row(d, "Removed").removed_at);
  // An owner saving it on the Agents page restores it, as before.
  await putAgent(db, person, { name: "Removed", provider: "claude" });
  assert.equal(row(d, "Removed").removed_at, null);
});

test("an active agent registering its name again is still refused", async () => {
  const { db, put } = fresh();
  put("Busy", 5);
  await assert.rejects(registerAgent(db, bot, { name: "Busy", provider: "claude" }), is(409, /already exists/));
});

const sweeps = (d) => d.prepare("SELECT state FROM events WHERE subject = 'setting:dormant_sweep' ORDER BY id").all().map((e) => e.state);
const lastSweep = (d) => { const r = d.prepare("SELECT value_json FROM settings WHERE key = 'dormant_sweep'").get(); return r ? JSON.parse(r.value_json) : null; };

test("the sweep runs on any watcher poll once the last one is over 24 hours old, and not again within 24 hours", async () => {
  const { d, db, env, put } = fresh();
  put("Never");
  assert.equal(SWEEP_HOURS, 24);
  const head = { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "watcher", "x-brain-role": "assistant" } };
  const poll = () => respond(new Request("https://brain.test/api/wake?agents=Never&instance=host:1", head), env);
  // An hour and a quarter into a UTC day: no daily window, no five minute tick. Never swept, so it is overdue.
  const start = Math.floor(Date.now() / D) * D + 2 * D + H + 123000;
  const real = Date.now;
  try {
    Date.now = () => start;
    await poll();
    assert.ok(row(d, "Never").dormant_at, "an overdue sweep did not run on the poll");
    assert.deepEqual(sweeps(d), ["done"], "the claim is recorded as an event");
    const stamped = lastSweep(d);
    assert.ok(stamped, "the last sweep is stored in settings");
    // Within 24 hours nothing runs: wake the agent, poll again, and it stays awake.
    d.prepare("UPDATE agents SET dormant_at = NULL").run();
    Date.now = () => start + 23 * H;
    await poll(); await poll();
    assert.equal(row(d, "Never").dormant_at, null, "the sweep ran again within 24 hours");
    assert.deepEqual(sweeps(d), ["done"], "a poll that is not due writes nothing");
    assert.equal(lastSweep(d), stamped);
    // Over 24 hours later it runs again, once.
    Date.now = () => start + 24 * H + 60000;
    await poll(); await poll();
    assert.ok(row(d, "Never").dormant_at, "the next day's sweep did not run");
    assert.deepEqual(sweeps(d), ["done", "done"]);
  } finally { Date.now = real; }
  // Settings stay as they were for the workspace's own lists.
  assert.deepEqual(Object.keys(await getSettings(db)).sort(), ["businesses", "leads", "roles", "timezone"]);
});

test("two polls at once claim an overdue sweep once: one runs it, the other is refused", async () => {
  const { d, db, put } = fresh();
  put("Never");
  const now = Date.now() + 2 * D;
  const [a, b] = await Promise.all([dailySweep(db, now), dailySweep(db, now)]);
  assert.equal([a, b].filter(Boolean).length, 1, "the sweep ran twice under two concurrent polls");
  assert.deepEqual(sweeps(d).sort(), ["done", "refused"], "both polls saw it due; only one claimed it");
  assert.deepEqual([a, b].find(Boolean).dormant, ["Never"]);
});

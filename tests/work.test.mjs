// P11: agents and their roles, check_in, projects whose plan a person
// approves before anything starts, the workspace's own lists, and that the
// rebuild of the events table in migration 0008 loses nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { createCard, updateCard, getCard, addNote, inbox } from "../src/cards.js";
import { DEFAULT_ROLES, getSettings, putSetting, putAgent, removeAgent, listAgents, checkIn, wakeList, createProject, getProject, listProjects, updateProject, proposePlan, approveProject } from "../src/work.js";
import { mcp } from "../src/mcp.js";
import { askPerson, answerAsk } from "../src/asks.js";
import { world } from "./helpers/d1.mjs";

const fresh = () => { const { d, env } = world(); return { d, env, db: tenantDb(env.DB, "northwind"), other: tenantDb(env.DB, "acme") }; };
const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
const events = (d) => d.prepare("SELECT kind, subject, state, actor FROM events ORDER BY id").all().map((r) => ({ ...r }));

test("a workspace starts with the default roles, and an owner's list replaces them for that workspace only", async () => {
  const { d, db, other } = fresh();
  assert.deepEqual((await getSettings(other)).roles, DEFAULT_ROLES);
  // Migration 0040: a workspace that was there before the list was shortened keeps the one it had.
  const kept = (await getSettings(db)).roles;
  for (const r of ["Outreach and prospecting", "New client acquisition", "Sales and CRM", "Client troubleshooting", "Support and ticketing"]) assert.ok(kept.includes(r), r);
  assert.equal(kept.length, 11);
  await assert.rejects(putSetting(db, person, "roles", []), is(400));
  await assert.rejects(putSetting(db, person, "roles", ["Engineer", "engineer"]), is(400, /twice/));
  await assert.rejects(putSetting(db, person, "colors", ["red"]), is(404));
  const s = await putSetting(db, person, "businesses", ["North", "South"]);
  assert.deepEqual(s.businesses, ["North", "South"]);
  assert.deepEqual((await getSettings(other)).businesses, [], "one tenant's list reached another");
  assert.deepEqual(events(d).filter((e) => e.kind === "setting").map((e) => [e.subject, e.state]), [["setting:roles", "refused"], ["setting:businesses", "done"]].slice(1));
});

test("an agent is a name, a provider, an account and roles the workspace knows; the same name is changed, not doubled", async () => {
  const { d, db, other } = fresh();
  await assert.rejects(putAgent(db, person, { name: "A", provider: "gemini" }), is(400, /provider/));
  await assert.rejects(putAgent(db, person, { name: "A", provider: "claude", roles: ["Wizard"] }), is(400, /not a role/));
  const a = await putAgent(db, person, { name: "Claude CRM", provider: "claude", account: "one@example.com", roles: ["Engineer"] });
  const again = await putAgent(db, person, { name: "Claude CRM", provider: "claude", account: "one@example.com", roles: ["Engineer", "Coordinator"] });
  assert.equal(again.id, a.id);
  assert.deepEqual(again.roles, ["Engineer", "Coordinator"]);
  // One account, two agents with different jobs.
  await putAgent(db, person, { name: "Claude Ads", provider: "claude", account: "one@example.com", roles: ["Marketing"] });
  assert.deepEqual((await listAgents(db)).map((x) => x.name), ["Claude Ads", "Claude CRM"]);
  assert.deepEqual(await listAgents(other), [], "one tenant's agents reached another");
  await removeAgent(db, person, a.id);
  assert.deepEqual((await listAgents(db)).map((x) => x.name), ["Claude Ads"]);
  assert.ok(events(d).filter((e) => e.kind === "agent").every((e) => e.state === "done" && e.actor === "sam"));
});

test("check_in marks the agent as here and hands it its work in one answer", async () => {
  const { d, db } = fresh();
  await putAgent(db, person, { name: "Codex Ads", provider: "codex", roles: ["Marketing"] });
  await putAgent(db, person, { name: "Main", provider: "claude", roles: ["Coordinator"] });
  const mine = await createCard(db, { name: "Codex Ads", kind: "assistant" }, { title: "Tag the page", lane: "progress", owner: "Codex Ads", action: "Add the tag" });
  await createCard(db, person, { title: "Write the ad", lane: "queued", role: "Marketing", priority: "high" });
  await createCard(db, person, { title: "Fix the server", lane: "queued", role: "Engineer", priority: "urgent" });
  await createCard(db, person, { title: "Anyone can take this", lane: "queued" });
  await createCard(db, person, { title: "Taken", lane: "queued", owner: "Main", role: "Marketing" });
  await addNote(db, person, mine.id, "Use the consent banner.", { kind: "instruction" });
  await createProject(db, person, { title: "Launch the offer" });
  assert.equal((await listAgents(db)).find((a) => a.name === "Codex Ads").state, "never");
  await assert.rejects(checkIn(db, bot, "Nobody"), is(404, /no agent named/));
  const r = await checkIn(db, bot, "Codex Ads");
  assert.deepEqual(r.inbox.map((i) => i.text), ["Use the consent banner."]);
  assert.deepEqual(r.holding.map((c) => c.title), ["Tag the page"]);
  assert.deepEqual(r.ready.map((c) => c.title), ["Write the ad", "Anyone can take this"], "another role's card, or a taken one, was offered");
  assert.equal(r.projects_to_plan, undefined, "an agent that does not coordinate was handed projects to plan");
  assert.deepEqual((await checkIn(db, bot, "Main")).projects_to_plan.map((p) => p.title), ["Launch the offer"]);
  const seen = (await listAgents(db)).find((a) => a.name === "Codex Ads");
  assert.equal(seen.state, "active");
  assert.deepEqual(seen.working.map((c) => c.title), ["Tag the page"]);
  d.prepare("UPDATE agents SET last_seen_at = '2026-01-01 00:00:00' WHERE name = 'Codex Ads'").run();
  assert.equal((await listAgents(db)).find((a) => a.name === "Codex Ads").state, "idle");
});

test("a project: an assistant proposes the plan, a person approves it, and nothing starts in between", async () => {
  const { d, db } = fresh();
  await putAgent(db, person, { name: "Main", provider: "claude", roles: ["Coordinator"] });
  await putAgent(db, person, { name: "Codex Ads", provider: "codex", roles: ["Marketing"] });
  await assert.rejects(createProject(db, person, { title: "x", status: "active" }), is(400, /draft/));
  const p = await createProject(db, person, { title: "Launch the dental offer", brief: "By December.", due: "2026-12-01", priority: "high" });
  assert.deepEqual([p.status, p.version, p.cards.length], ["draft", 1, 0]);
  await assert.rejects(approveProject(db, person, p.id, 1), is(400, /no plan/));
  const plan = { cards: [{ title: "Write the funnel", role: "Marketing", action: "Draft the page copy" }, { title: "Build the page", role: "Engineer", priority: "high" }], agents: [{ agent: "Codex Ads", role: "Marketing" }] };
  await assert.rejects(proposePlan(db, bot, p.id, 1, { cards: [{ title: "Sneak", lane: "progress" }] }), is(400, /does not set lane/));
  await assert.rejects(proposePlan(db, bot, p.id, 1, { cards: [{ title: "x", role: "Wizard" }] }), is(400, /not a role/));
  await assert.rejects(proposePlan(db, bot, p.id, 1, { ...plan, agents: [{ agent: "Ghost" }] }), is(400, /no agent named/));
  assert.equal((await getProject(db, p.id)).cards.length, 0, "a refused plan left cards behind");
  await assert.rejects(proposePlan(db, bot, p.id, 7, plan), is(409));
  assert.equal((await getProject(db, p.id)).cards.length, 0, "a stale plan left cards behind");
  const proposed = await proposePlan(db, bot, p.id, 1, plan);
  assert.deepEqual([proposed.status, proposed.version], ["proposed", 2]);
  assert.deepEqual(proposed.cards.map((c) => [c.title, c.lane, c.role, c.project_id === p.id]), [["Write the funnel", "inbox", "Marketing", true], ["Build the page", "inbox", "Engineer", true]]);
  assert.deepEqual(proposed.agents, [{ name: "Codex Ads", provider: "codex", role: "Marketing" }]);
  // Nothing starts before a person says so, and an assistant is not a person.
  const card = proposed.cards[0];
  await assert.rejects(updateCard(db, bot, card.id, card.version, { lane: "progress", owner: "Codex Ads" }), is(400, /not approved yet/));
  await assert.rejects(approveProject(db, bot, p.id, 2), is(403, /only a person/));
  await assert.rejects(approveProject(db, person, p.id, 1), is(409));
  assert.equal((await getCard(db, card.id)).lane, "inbox", "a refused approval released the cards");
  const active = await approveProject(db, person, p.id, 2);
  assert.deepEqual([active.status, active.approved_by], ["active", "sam"]);
  assert.deepEqual(active.cards.map((c) => c.lane), ["queued", "queued"]);
  const now = await getCard(db, card.id);
  const working = await updateCard(db, bot, card.id, now.version, { lane: "progress", owner: "Codex Ads" });
  assert.equal(working.lane, "progress");
  await assert.rejects(approveProject(db, person, p.id, 3), is(400, /already approved/));
  await assert.rejects(proposePlan(db, bot, p.id, 3, plan), is(400, /already has its plan/));
  assert.deepEqual((await listProjects(db, { status: "active" })).map((x) => [x.title, x.progress.total, x.progress.done]), [["Launch the dental offer", 2, 0]]);
  const ev = events(d).filter((e) => e.kind === "project");
  assert.ok(ev.some((e) => e.state === "refused") && ev.filter((e) => e.state === "done").length === 3, "create, plan and approve are each on record, and so is a refusal");
});

test("a card can only name a project that exists, and a project is finished, parked and reopened by its version", async () => {
  const { db, other } = fresh();
  await assert.rejects(createCard(db, person, { title: "Orphan", project_id: "nope" }), is(400, /no such project/));
  const p = await createProject(db, person, { title: "P" });
  await assert.rejects(createCard(other, person, { title: "Another tenant's", project_id: p.id }), is(400, /no such project/));
  await assert.rejects(getProject(other, p.id), is(404));
  await assert.rejects(updateProject(db, person, p.id, 1, { status: "active" }), is(400, /cannot become active/));
  await assert.rejects(updateProject(db, person, p.id, 1, { status: "done" }), is(400));
  await assert.rejects(updateProject(db, person, p.id, 1, { owner: "x" }), is(400, /not a project field/));
  const parked = await updateProject(db, person, p.id, 1, { status: "parked", title: "P2" });
  assert.deepEqual([parked.status, parked.title, parked.version], ["parked", "P2", 2]);
  await assert.rejects(updateProject(db, person, p.id, 1, { title: "stale" }), is(409));
  await assert.rejects(updateProject(db, person, p.id, 2, { status: "active" }), is(400), "a project that was never approved was started by reopening it");
});

test("over HTTP: only an owner manages agents and lists, anyone signed in reads them, and a person approves", async () => {
  const { env } = fresh();
  const call = (path, { method = "GET", body, role = "owner" } = {}) => respond(new Request(`https://brain.test${path}`, {
    method, headers: { "content-type": "application/json", "x-brain-tenant": "northwind", "x-brain-actor": "sam", "x-brain-role": role },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env);
  assert.equal((await call("/api/agents", { method: "POST", role: "member", body: { name: "A", provider: "claude" } })).status, 403);
  assert.equal((await call("/api/settings/roles", { method: "PUT", role: "member", body: { value: ["X"] } })).status, 403);
  assert.equal((await call("/api/agents", { method: "POST", body: { name: "A", provider: "claude", roles: ["Engineer"] } })).status, 201);
  assert.deepEqual((await (await call("/api/agents", { role: "member" })).json()).agents.map((a) => a.name), ["A"]);
  assert.deepEqual((await (await call("/api/settings", { role: "member" })).json()).settings.roles, (await getSettings(tenantDb(env.DB, "northwind"))).roles);
  const { project } = await (await call("/api/projects", { method: "POST", role: "member", body: { title: "Web" } })).json();
  assert.equal((await call(`/api/projects/${project.id}/plan`, { method: "POST", body: { if_version: 1, cards: [{ title: "One" }] } })).status, 200);
  // An assistant's session cannot approve.
  assert.equal((await call(`/api/projects/${project.id}/approve`, { method: "POST", role: "assistant", body: { if_version: 2 } })).status, 403);
  const ok = await call(`/api/projects/${project.id}/approve`, { method: "POST", role: "member", body: { if_version: 2 } });
  assert.equal((await ok.json()).project.status, "active");
});

test("migration 0008 rebuilds events and keeps every row and id, and adds the card columns", () => {
  const dir = new URL("../migrations/", import.meta.url);
  const files = readdirSync(dir).filter((n) => n.endsWith(".sql")).sort();
  const at = files.indexOf("0008_agents_projects.sql");
  assert.ok(at > 0);
  const d = new DatabaseSync(":memory:");
  for (const f of files.slice(0, at)) d.exec(readFileSync(new URL(f, dir), "utf8"));
  d.exec("INSERT INTO tenants (id, name) VALUES ('northwind', 'Acme Group'), ('acme', 'Acme')");
  d.exec("INSERT INTO cards (tenant_id, id, lane, title) VALUES ('northwind', 'c1', 'needs', 'Kept')");
  const ins = d.prepare("INSERT INTO events (id, tenant_id, card_id, at, actor, kind, changes_json, state, why, actor_kind) VALUES (?, ?, 'c1', '2026-11-01 10:00:00', 'sam', ?, '{\"a\":[1,2]}', ?, ?, ?)");
  ins.run(3, "northwind", "create", "done", null, "person"); ins.run(9, "acme", "update", "refused", "stale version", "assistant"); ins.run(12, "northwind", "import", "started", null, null);
  const before = d.prepare("SELECT * FROM events ORDER BY id").all().map((r) => ({ ...r }));
  d.exec(readFileSync(new URL("0008_agents_projects.sql", dir), "utf8"));
  const after = d.prepare("SELECT * FROM events ORDER BY id").all().map((r) => ({ ...r }));
  assert.deepEqual(after.map(({ subject, ...old }) => old), before, "an event changed in the rebuild");
  assert.ok(after.every((r) => r.subject === null));
  d.exec("INSERT INTO events (tenant_id, actor, kind, subject) VALUES ('northwind', 'sam', 'project', 'project:1')");
  assert.equal(d.prepare("SELECT MAX(id) AS id FROM events").get().id, 13, "ids started again below the old ones");
  assert.throws(() => d.exec("INSERT INTO events (tenant_id, actor, kind) VALUES ('northwind', 'j', 'gossip')"), /CHECK/);
  assert.ok(d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'events_card' AND tbl_name = 'events'").get());
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'events_0008'").get().n, 0);
  assert.deepEqual({ ...d.prepare("SELECT title, project_id, role FROM cards WHERE id = 'c1'").get() }, { title: "Kept", project_id: null, role: null });
});

test("a person cannot start an assistant's work: the card waits in Ready, assigned, and says whether it has been seen", async () => {
  const { d, db } = fresh();
  const { listCards } = await import("../src/cards.js");
  await putAgent(db, person, { name: "Codex Ads", provider: "codex", roles: ["Marketing"] });
  const c = await createCard(db, person, { title: "Write the ad" });
  const moved = await updateCard(db, person, c.id, 1, { lane: "progress", owner: "Codex Ads" });
  assert.equal(moved.lane, "queued", "a card nobody has seen was shown as Working");
  assert.match(moved.notice, /Codex Ads has to pick this up itself/);
  assert.deepEqual(moved.pickup, { assigned_to: "Codex Ads", seen_since_assigned: false, agent_last_seen_at: null });
  assert.equal((await listCards(db, { lane: "queued" }))[0].pickup.seen_since_assigned, false);
  // Created straight into Working for an assistant: the same.
  const made = await createCard(db, person, { title: "Another", lane: "progress", owner: "Codex Ads" });
  assert.deepEqual([made.lane, !!made.notice], ["queued", true]);
  // The assistant checks in: it is handed the card, and the card says it was seen.
  d.prepare("UPDATE cards SET updated_at = '2026-11-01 09:00:00'").run();
  const r = await checkIn(db, bot, "Codex Ads");
  assert.deepEqual(r.assigned.map((x) => x.title).sort(), ["Another", "Write the ad"]);
  assert.deepEqual(r.holding, []);
  const seen = await getCard(db, c.id);
  assert.equal(seen.pickup.seen_since_assigned, true);
  // The assistant claims it: now it really is Working, and nothing says "assigned" any more.
  const claimed = await updateCard(db, { name: "Codex Ads", kind: "assistant" }, c.id, seen.version, { lane: "progress", action: "Draft three headlines" });
  assert.deepEqual([claimed.lane, claimed.pickup, claimed.notice], ["progress", undefined, undefined]);
  // A person doing their own work, or naming somebody who is not an agent, moves to Working as before.
  const own = await createCard(db, person, { title: "Record the video", lane: "progress", owner: "Sam", action: "Record it" });
  assert.deepEqual([own.lane, own.pickup, own.notice], ["progress", undefined, undefined]);
});

test("an assistant registers itself once over MCP and can then check in; it cannot change an agent that exists", async () => {
  const { db } = fresh();
  const { mcp } = await import("../src/mcp.js");
  const who = { tenant: "northwind", actor: "sam via Claude" };
  const call = async (name, args) => (await mcp(db, who, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).result;
  const none = await call("check_in", { agent: "Claude CRM engineer" });
  assert.equal(none.isError, true);
  assert.match(none.content[0].text, /call register_agent first/);
  assert.deepEqual(JSON.parse((await call("list_roles", {})).content[0].text).roles, (await getSettings(db)).roles);
  assert.equal((await call("register_agent", { name: "Claude CRM engineer", provider: "claude", roles: ["Wizard"] })).isError, true);
  const made = JSON.parse((await call("register_agent", { name: "Claude CRM engineer", provider: "claude", account: "one@example.com", roles: ["Engineer", "Sales and CRM"] })).content[0].text);
  assert.deepEqual([made.name, made.provider, made.roles], ["Claude CRM engineer", "claude", ["Engineer", "Sales and CRM"]]);
  // A new assistant is told what to do next, and gets the rules as one block to keep in its memory, with its own name in them.
  assert.match(made.start_here.now.join(" "), /check_in with agent "Claude CRM engineer"/);
  for (const must of [/owner "Claude CRM engineer"/, /ask_person is the only way/, /kind decision: 2 to 5 options, my recommendation first/, /Reply with/, /lane "staging"/, /recall/]) assert.match(made.start_here.remember_this, must);
  assert.doesNotMatch(made.start_here.remember_this, /[\u2013\u2014]/, "a dash in the rules");
  const again = await call("register_agent", { name: "Claude CRM engineer", provider: "codex", roles: [] });
  assert.equal(again.isError, true, "an assistant rewrote an agent that already existed");
  assert.match(again.content[0].text, /already exists/);
  assert.deepEqual((await listAgents(db)).map((a) => [a.name, a.provider, a.roles.length]), [["Claude CRM engineer", "claude", 2]]);
  assert.equal(JSON.parse((await call("check_in", { agent: "Claude CRM engineer" })).content[0].text).agent.name, "Claude CRM engineer");
  // A removed agent's name is not free for an assistant to take back.
  await removeAgent(db, person, made.id);
  assert.equal((await call("register_agent", { name: "Claude CRM engineer", provider: "claude" })).isError, true);
});

test("an instruction addressed to an agent wakes that agent, not the card's owner, and a note cannot be addressed", async () => {
  const { db } = fresh();
  const person = { name: "sam", kind: "person" };
  for (const name of ["Builder", "Coordinator One"]) await putAgent(db, person, { name, provider: "claude", roles: ["Engineer"] });
  const c = await createCard(db, { name: "sam via Claude", kind: "assistant" }, { title: "Owner picker", lane: "progress", owner: "Builder", action: "Ship it" });
  await assert.rejects(addNote(db, person, c.id, "For the record", { kind: "note", to: "Coordinator One" }), (e) => e.status === 400);
  await addNote(db, person, c.id, "Check this before it ships", { kind: "instruction", to: "Coordinator One" });
  await addNote(db, person, c.id, "And keep going", { kind: "instruction" });
  const box = await inbox(db);
  assert.deepEqual(box.map((i) => i.to), ["Coordinator One", "Builder"]);
  const wake = await wakeList(db);
  assert.deepEqual(wake.agents.map((a) => [a.agent, a.items.length]).sort(), [["Builder", 1], ["Coordinator One", 1]]);
  assert.equal((await getCard(db, c.id)).log[0].to, "Coordinator One");
});

test("an assigned card the agent saw and left in Ready is brought up again, and check_in says to start", async () => {
  const { d, db } = fresh();
  const person = { name: "sam", kind: "person" };
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"] });
  const c = await createCard(db, person, { title: "Admin for leads", lane: "queued", owner: "Builder" });
  const told = await checkIn(db, { name: "sam via Claude", kind: "assistant" }, "Builder");
  assert.equal(told.assigned.length, 1);
  assert.match(told.do_now, /Claim every card in assigned now/);
  // Just seen: nothing to nudge about yet.
  assert.deepEqual((await wakeList(db)).agents, []);
  // An hour later it is still in Ready: it counts again, stamped with the current hour.
  d.prepare("UPDATE cards SET updated_at = datetime('now', '-90 minutes') WHERE id = ?").run(c.id);
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-60 minutes')").run();
  const wake = await wakeList(db);
  assert.deepEqual(wake.agents.map((a) => [a.agent, a.items[0].kind]), [["Builder", "unclaimed"]]);
  assert.match(wake.agents[0].latest, /^\d{4}-\d{2}-\d{2} \d{2}:00:00$/);
  // Claimed: it stops.
  await updateCard(db, { name: "sam via Claude", kind: "assistant" }, c.id, 1, { lane: "progress", owner: "Builder", action: "Build the list" });
  assert.deepEqual((await wakeList(db)).agents, []);
  // An agent with nothing assigned is told nothing extra.
  assert.equal((await checkIn(db, { name: "sam via Claude", kind: "assistant" }, "Builder")).do_now, undefined);
});

test("a card a person files reaches the coordinators at once, again every hour while unsorted, and stops when it is sorted", async () => {
  const { d, db } = fresh();
  const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
  await putAgent(db, person, { name: "Lead", provider: "claude", roles: ["Coordinator"] });
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"] });
  await checkIn(db, bot, "Lead"); await checkIn(db, bot, "Builder");
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-5 minutes')").run();
  const c = await createCard(db, person, { title: "How does Robin get access?", lane: "inbox" });
  // Filed after the coordinator was last here: it is nudged, and the engineer is not.
  let wake = await wakeList(db);
  assert.deepEqual(wake.agents.map((a) => [a.agent, a.items[0].kind]), [["Lead", "filed"]]);
  // The coordinator's check_in carries the card and says to sort it; the engineer's does not.
  const lead = await checkIn(db, bot, "Lead");
  assert.deepEqual(lead.to_sort.map((x) => x.id), [c.id]);
  assert.match(lead.do_now, /Sort every card in to_sort now/);
  assert.equal((await checkIn(db, bot, "Builder")).to_sort, undefined);
  // Seen and left there: nothing for half an hour, then once an hour.
  assert.deepEqual((await wakeList(db)).agents, []);
  d.prepare("UPDATE cards SET created_at = datetime('now', '-2 hours') WHERE id = ?").run(c.id);
  wake = await wakeList(db);
  assert.deepEqual(wake.agents.map((a) => [a.agent, a.items[0].kind]), [["Lead", "unsorted"]]);
  // Sorted: it leaves the Inbox and the nudges stop for the coordinator.
  await updateCard(db, bot, c.id, 1, { lane: "progress", owner: "Lead", action: "Answer Robin" });
  assert.deepEqual((await wakeList(db)).agents, []);
  assert.equal((await checkIn(db, bot, "Lead")).to_sort, undefined);
});

test("a card in Ready for release that nothing moves goes back to its owner until it has an ask or moves", async () => {
  const { d, db } = fresh();
  const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"] });
  const c = await createCard(db, bot, { title: "Call notes", lane: "staging", owner: "Builder", action: "Ships in the next release" });
  await checkIn(db, bot, "Builder");
  // Just written: nothing yet.
  assert.deepEqual((await wakeList(db)).agents, []);
  assert.equal((await checkIn(db, bot, "Builder")).to_release, undefined);
  // Five hours with nothing written and no ask: it comes back, in the wake list and in check_in with the order to move it.
  d.prepare("UPDATE cards SET updated_at = datetime('now', '-5 hours') WHERE id = ?").run(c.id);
  d.prepare("UPDATE card_log SET at = datetime('now', '-5 hours') WHERE card_id = ?").run(c.id);
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-5 hours')").run();
  const wake = await wakeList(db);
  assert.deepEqual(wake.agents.map((a) => [a.agent, a.items.map((i) => i.kind)]), [["Builder", ["release_stuck"]]]);
  assert.match(wake.agents[0].latest, /^\d{4}-\d{2}-\d{2} (00|04|08|12|16|20):00:00$/, "stamped every four hours");
  const told = await checkIn(db, bot, "Builder");
  assert.deepEqual(told.to_release.map((x) => x.id), [c.id]);
  assert.match(told.do_now, /Move every card in to_release now/);
  // Told: the watcher stops typing until the next four hour window, even though the card has not moved yet.
  assert.deepEqual((await wakeList(db)).agents, []);
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-5 hours')").run();
  // The owner asks for the production approval: the card is moving, so it stops.
  const { askPerson } = await import("../src/asks.js");
  await askPerson(db, bot, c.id, [{ kind: "approval", text: "Approve CRM release 1752", then: "It ships.", how: "Merges #1752 to main." }]);
  assert.deepEqual((await wakeList(db)).agents, []);
  assert.equal((await checkIn(db, bot, "Builder")).to_release, undefined);
  // Moved back to Ready for release with the approval still open, and quiet for hours: still not nudged, the person has it.
  const { getCard } = await import("../src/cards.js");
  // A session can no longer do this (P91); a card moved before that rule, or by a person, still can be.
  await updateCard(db, { name: "sam", kind: "person" }, c.id, (await getCard(db, c.id)).version, { lane: "staging" });
  d.prepare("UPDATE cards SET updated_at = datetime('now', '-5 hours') WHERE id = ?").run(c.id);
  d.prepare("UPDATE card_log SET at = datetime('now', '-5 hours') WHERE card_id = ?").run(c.id);
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-5 hours')").run();
  assert.deepEqual((await wakeList(db)).agents, []);
  assert.equal((await checkIn(db, bot, "Builder")).to_release, undefined);
});

test("an agent with nothing in Working is told to take the next card ready for its roles, and nobody else is", async () => {
  const { d, db } = fresh();
  const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"] });
  await putAgent(db, person, { name: "Writer", provider: "claude", roles: ["Marketing"] });
  await putAgent(db, person, { name: "Busy", provider: "claude", roles: ["Engineer"] });
  await createCard(db, bot, { title: "Held", lane: "progress", owner: "Busy", action: "Building" });
  const c = await createCard(db, person, { title: "Fix the pins", lane: "queued", role: "Engineer" });
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-2 hours')").run();
  const wake = await wakeList(db);
  assert.deepEqual(wake.agents.map((a) => [a.agent, a.items.map((i) => [i.kind, i.card_id])]), [["Builder", [["ready_for_you", c.id]]]]);
  assert.match((await checkIn(db, bot, "Builder")).do_now, /You hold nothing in Working\. Take the first card in ready now/);
  assert.equal((await checkIn(db, bot, "Busy")).do_now, undefined, "an agent with work in hand is not pulled away");
  assert.equal((await checkIn(db, bot, "Writer")).do_now, undefined, "a card for another role is not offered");
  // Just checked in: not nudged again for half an hour.
  assert.deepEqual((await wakeList(db)).agents, []);
});

test("the board flags a quiet Ready for release card at the same hour the owner is told, and shows what it waits on", async () => {
  const { BOARD_JS } = await import("../src/board.js");
  const { RELEASE_STALE_HOURS } = await import("../src/work.js");
  assert.ok(BOARD_JS.includes(`const RELEASE_QUIET_HOURS = ${RELEASE_STALE_HOURS};`), "board and wake list agree on the hours");
  assert.ok(BOARD_JS.includes('waits ? "Waiting on: " : ""'), "a staging card with waiting shows it");
  const { GUIDE } = await import("../src/guide.js");
  assert.match(GUIDE, /to_release/);
});

test("a card in Working that nothing moves goes back to its owner; one that waits on a person with no ask is in check_in within the hour, not in the wake count", async () => {
  const { d, db } = fresh();
  d.prepare("INSERT INTO members (tenant_id, email, name, role) VALUES ('northwind', 'sam@example.com', 'Sam', 'owner')").run();
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"] });
  const quiet = await createCard(db, bot, { title: "Engine runtime", lane: "progress", owner: "Builder", action: "Build the steps" });
  const blocked = await createCard(db, bot, { title: "Worker skeleton", lane: "progress", owner: "Builder", action: "Create the Worker", waiting: "Sam to approve wrangler in this session" });
  const other = await createCard(db, bot, { title: "Pins", lane: "progress", owner: "Builder", action: "Anchor pins", waiting: "Samville build server" });
  for (const id of [quiet.id, blocked.id, other.id]) {
    d.prepare("UPDATE cards SET updated_at = datetime('now', '-45 minutes') WHERE id = ?").run(id);
    d.prepare("UPDATE card_log SET at = datetime('now', '-45 minutes') WHERE card_id = ?").run(id);
  }
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-5 hours')").run();
  // 45 minutes: check_in already lists the card that names a person and asks nothing. It is not an hourly wake item,
  // since the daily unasked sweep puts it in the inbox once (P175). "Samville" is not Sam.
  let wake = await wakeList(db);
  assert.deepEqual(wake.agents, []);
  let told = await checkIn(db, bot, "Builder");
  assert.deepEqual(told.to_move.map((x) => [x.id, x.waits_on_a_person]), [[blocked.id, true]]);
  assert.match(told.do_now, /Move every card in to_move now/);
  assert.match(told.do_now, /says it waits on a person, in waiting or in its next step, but has no open ask/);
  // Five hours: every quiet card in Working is back, as work_stuck.
  for (const id of [quiet.id, blocked.id, other.id]) d.prepare("UPDATE cards SET updated_at = datetime('now', '-5 hours') WHERE id = ?").run(id);
  d.prepare("UPDATE card_log SET at = datetime('now', '-5 hours')").run();
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-5 hours')").run();
  wake = await wakeList(db);
  assert.deepEqual(wake.agents[0].items.map((i) => [i.kind, i.card_id]).sort(), [["work_stuck", quiet.id], ["work_stuck", other.id]].sort());
  // It asks Sam: that card leaves the list, the others stay.
  const { askPerson } = await import("../src/asks.js");
  await askPerson(db, bot, blocked.id, [{ kind: "action", text: "Approve wrangler for the funnels session", then: "The Worker and D1 get created.", how: "In the Host-Funnels window, answer yes to the wrangler prompt" }]);
  told = await checkIn(db, bot, "Builder");
  assert.deepEqual(told.to_move.map((x) => x.id).sort(), [quiet.id, other.id].sort());
  assert.doesNotMatch(told.do_now, /names a person/);
});

test("the board can see whether the watcher is polling, who it cannot reach, and who has work but is not answering", async () => {
  const { d, db, env } = fresh();
  const { notePoll, watchStatus, WATCH_SILENT_MINUTES } = await import("../src/watch.js");
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"] });
  await putAgent(db, person, { name: "Remote", provider: "codex", roles: ["Marketing"] });
  assert.equal((await watchStatus(db)).state, "never");
  await notePoll(db, "tok1", "Builder,bad;name");
  let s = await watchStatus(db);
  assert.equal(s.state, "ok");
  assert.deepEqual(s.watchers[0].agents, ["Builder"], "only safe names are kept");
  assert.deepEqual(s.unreachable, ["Remote"]);
  // Builder has had a card assigned for hours and has not checked in for two.
  const c = await createCard(db, person, { title: "Fix pins", lane: "queued", owner: "Builder" });
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-2 hours') WHERE name = 'Builder'").run();
  d.prepare("UPDATE cards SET updated_at = datetime('now', '-3 hours') WHERE id = ?").run(c.id);
  s = await watchStatus(db);
  assert.deepEqual(s.not_responding.map((x) => x.agent), ["Builder"]);
  // The watcher stops: after WATCH_SILENT_MINUTES the board says so.
  d.prepare(`UPDATE watchers SET last_poll_at = datetime('now', '-${WATCH_SILENT_MINUTES + 2} minutes')`).run();
  s = await watchStatus(db);
  assert.equal(s.state, "silent");
  assert.ok(s.silent_minutes >= WATCH_SILENT_MINUTES);
  // It polls again: the stamp moves and the board says ok. Polls within a minute do not write again.
  await notePoll(db, "tok1", "Builder");
  assert.equal((await watchStatus(db)).state, "ok", "a poll after a quiet spell refreshes the stamp");
  const at = d.prepare("SELECT last_poll_at FROM watchers").get().last_poll_at;
  await notePoll(db, "tok1", "Builder");
  assert.equal(d.prepare("SELECT last_poll_at FROM watchers").get().last_poll_at, at);
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM watchers").get().n, 1);
});

test("saving an agent without a note keeps its note; sending one changes it, and the board's form sends it", async () => {
  const { db } = fresh();
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"], note: "Runs in tmux projects:5" });
  await putAgent(db, person, { name: "Builder", provider: "claude", account: "me@example.com", roles: ["Engineer"] });
  let a = (await listAgents(db)).find((x) => x.name === "Builder");
  assert.equal(a.note, "Runs in tmux projects:5");
  assert.equal(a.account, "me@example.com");
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"], note: "Has the Brain connector now" });
  assert.equal((await listAgents(db)).find((x) => x.name === "Builder").note, "Has the Brain connector now");
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"], note: "" });
  assert.equal((await listAgents(db)).find((x) => x.name === "Builder").note, null, "an empty note clears it");
  const { BOARD_JS } = await import("../src/board.js");
  const form = BOARD_JS.slice(BOARD_JS.indexOf("function agentForm("), BOARD_JS.indexOf("function agentForm(") + 3000);
  assert.match(form, /note: note\.value/);
  assert.match(form, /note\.value = g\.note \|\| ""/);
});

test("a next step that says it waits on a person counts like waiting does; one that only mentions them in the past does not", async () => {
  const { d, db } = fresh();
  d.prepare("INSERT INTO members (tenant_id, email, name, role) VALUES ('northwind', 'sam@example.com', 'Sam', 'owner')").run();
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"] });
  const steps = {
    once: "Create the D1 databases once Sam allows wrangler in this window, then deploy staging.",
    merges: "Main opens one bundle PR to main; Sam merges it.",
    to: "Sam to set FUNNELS_READ_KEY on both Workers.",
    colon: "Sam: call Tessa (555) 010-0142, then Hilltown Dental.",
    later: "Ship it.\nSam: confirm the price on staging.",
    mention: "Ask the Samville office for their hours: they open at 9.",
    past: "Merged to staging by Main at Sam's yes (8734cb8d). Next: test on staging.",
    none: "Build the engine runtime and the lead store.",
    // From card b98c3457 (13 Nov): a session waiting on Sam at a prompt, said only in the next step.
    accepts: "Host-Notes is started. It's waiting at its folder trust prompt (Sam accepts it in its window).",
    go: "Preparing Host-Notes; starting it on Sam's go in the Host-Main window.",
    chose: "Sam chose Start a session. Preparing the repo and the brief.",
    // From card 2ffc6bff (13 Nov): drafts finished, the person never asked.
    approval: "Review the restaurant social drafts and verify inquiry tracking before seeking approval for any posting or paid test.",
    drafts: "Drafts are ready for your review on this card.",
    agentReview: "Waits on Codex's re-review of #11 before the release.",
  };
  const ids = {};
  for (const [k, action] of Object.entries(steps)) ids[k] = (await createCard(db, bot, { title: "Card " + k, lane: "progress", owner: "Builder", action })).id;
  d.prepare("UPDATE cards SET updated_at = datetime('now', '-45 minutes')").run();
  d.prepare("UPDATE card_log SET at = datetime('now', '-45 minutes')").run();
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-5 hours')").run();
  const told = await checkIn(db, bot, "Builder");
  assert.deepEqual(told.to_move.map((x) => x.id).sort(), [ids.once, ids.merges, ids.to, ids.colon, ids.later, ids.accepts, ids.go, ids.approval, ids.drafts].sort());
  assert.ok(told.to_move.every((x) => x.waits_on_a_person));
  assert.match(told.do_now, /says it waits on a person, in waiting or in its next step, but has no open ask/);
});

test("an assistant cannot give a card an owner nothing can reach; coordinators are handed the ones already there", async () => {
  const { d, db } = fresh();
  d.prepare("INSERT INTO members (tenant_id, email, name, role) VALUES ('northwind', 'sam@example.com', 'Sam', 'owner')").run();
  await putAgent(db, person, { name: "Lead", provider: "claude", roles: ["Coordinator"] });
  await putAgent(db, person, { name: "Host-CRM", provider: "claude", roles: ["Engineer"] });
  // Refused for an assistant: two names, a description, an unregistered name. Allowed: an agent (any case, stored as registered), a person.
  for (const owner of ["Codex (ads and tracking) + Lead-Main", "CRM session (dev-two, tmux projects:1)", "Business-CRM"]) {
    await assert.rejects(createCard(db, bot, { title: "X", lane: "queued", owner }), is(400, /owner must be one registered agent or a person/));
  }
  assert.equal((await createCard(db, bot, { title: "Y", lane: "queued", owner: "host-crm" })).owner, "Host-CRM");
  assert.equal((await createCard(db, bot, { title: "Z", lane: "queued", owner: "Sam" })).owner, "Sam");
  // Cards already owned by such names (written before the rule, or by a person) go to the coordinator.
  const loose = await createCard(db, person, { title: "Partner check fixes", lane: "staging", owner: "Business-CRM" });
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-2 hours')").run();
  const wake = await wakeList(db);
  assert.deepEqual(wake.agents.filter((a) => a.agent === "Lead").map((a) => a.items.map((i) => [i.kind, i.card_id])), [[["misowned", loose.id]]]);
  const told = await checkIn(db, bot, "Lead");
  assert.deepEqual(told.to_reassign.map((x) => [x.id, x.owner]), [[loose.id, "Business-CRM"]]);
  assert.match(told.do_now, /Fix every card in to_reassign now/);
  assert.equal((await checkIn(db, bot, "Host-CRM")).to_reassign, undefined, "only coordinators are handed them");
  // Given a real owner, it leaves the list.
  await updateCard(db, bot, loose.id, loose.version, { owner: "Host-CRM" });
  assert.equal((await checkIn(db, bot, "Lead")).to_reassign, undefined);
});

test("the watch status calls an agent not answering only when the watcher reaches it; chat sessions are listed apart", async () => {
  const { d, db } = fresh();
  const { notePoll, watchStatus } = await import("../src/watch.js");
  await putAgent(db, person, { name: "Tmux", provider: "claude", roles: ["Engineer"] });
  await putAgent(db, person, { name: "Chat", provider: "claude", roles: ["Engineer"] });
  for (const owner of ["Tmux", "Chat"]) await createCard(db, person, { title: "Do " + owner, lane: "queued", owner });
  d.prepare("UPDATE cards SET updated_at = datetime('now', '-3 hours')").run();
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-2 hours')").run();
  // An old watcher that does not say who it reaches: nobody is blamed, and the board asks for the update.
  await notePoll(db, "tok1", "");
  let s = await watchStatus(db);
  assert.equal(s.knows_reach, false);
  assert.deepEqual([s.not_responding, s.chat_waiting, s.unreachable], [[], [], []]);
  // It says it reaches Tmux: Tmux is not answering, Chat is a chat session with work waiting.
  d.prepare("UPDATE watchers SET last_poll_at = datetime('now', '-3 minutes')").run();
  await notePoll(db, "tok1", "Tmux");
  s = await watchStatus(db);
  assert.equal(s.knows_reach, true);
  assert.deepEqual(s.not_responding.map((x) => x.agent), ["Tmux"]);
  assert.deepEqual(s.chat_waiting.map((x) => x.agent), ["Chat"]);
  assert.equal(s.misowned, 0);
});

test("a card that waits on another card is not stuck while that card is open, and is once it is done", async () => {
  const { d, db } = fresh();
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"] });
  const gate = await createCard(db, bot, { title: "8. Prove it end to end (gate)", lane: "progress", owner: "Builder", action: "Bundle the release" });
  const { askPerson } = await import("../src/asks.js");
  await askPerson(db, bot, gate.id, [{ kind: "approval", text: "Approve CRM bundle 1752 for production", then: "It ships.", how: "Merges #1752 to main." }]);
  const short = gate.id.slice(0, 8);
  const rel = await createCard(db, bot, { title: "Inbox v1.2", lane: "staging", owner: "Builder", action: "Ships in bundle 1752", waiting: "Approval A on card " + short + " (bundle 1752)" });
  const lone = await createCard(db, bot, { title: "Reopen proposals", lane: "staging", owner: "Builder", action: "Next production release" });
  for (const id of [rel.id, lone.id, gate.id]) {
    d.prepare("UPDATE cards SET updated_at = datetime('now', '-6 hours') WHERE id = ?").run(id);
    d.prepare("UPDATE card_log SET at = datetime('now', '-6 hours') WHERE card_id = ?").run(id);
  }
  d.prepare("UPDATE asks SET asked_at = datetime('now', '-6 hours')").run();
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-6 hours')").run();
  // The gate card has an open ask: the card waiting on it is fine; the one waiting on nothing is stuck.
  let told = await checkIn(db, bot, "Builder");
  assert.deepEqual(told.to_release.map((x) => x.id), [lone.id]);
  // The ask is answered and the gate card goes quiet: the waiting card still waits on an open card, so it is not
  // stuck; the gate card is the one nudged (P175).
  d.prepare("UPDATE asks SET state = 'answered'").run();
  d.prepare("UPDATE cards SET lane = 'progress', updated_at = datetime('now', '-6 hours') WHERE id = ?").run(gate.id);
  d.prepare("UPDATE card_log SET at = datetime('now', '-6 hours')").run();
  told = await checkIn(db, bot, "Builder");
  assert.deepEqual(told.to_release.map((x) => x.id), [lone.id]);
  assert.deepEqual(told.to_move.map((x) => x.id), [gate.id]);
  // The gate card is finished: the wait is over, and the waiting card is stuck too.
  d.prepare("UPDATE cards SET lane = 'done' WHERE id = ?").run(gate.id);
  told = await checkIn(db, bot, "Builder");
  assert.deepEqual(told.to_release.map((x) => x.id).sort(), [rel.id, lone.id].sort());
});

// Inboxes (P53): an agent's check_in holds only instructions for it; a handled instruction leaves; the watch counts neither.
test("(a) an agent's check_in inbox holds only instructions addressed to it; a coordinator also gets the unrouted ones", async () => {
  const { db } = fresh();
  await putAgent(db, person, { name: "Host-Main", provider: "claude", roles: ["Operations"] });
  await putAgent(db, person, { name: "Host-CRM", provider: "claude", roles: ["Engineer"] });
  await putAgent(db, person, { name: "Lead", provider: "claude", roles: ["Coordinator"] });
  const crm = await createCard(db, bot, { title: "Partner events", lane: "staging", owner: "Host-CRM" });
  const loose = await createCard(db, person, { title: "Tessa reply", lane: "queued", owner: "Business-CRM" });
  await addNote(db, person, crm.id, "I think this is good. proceed.", { kind: "instruction" });
  await addNote(db, person, loose.id, "Add a follow-up task after a proposal.", { kind: "instruction", to: "Business-CRM" });
  assert.deepEqual((await checkIn(db, bot, "Host-Main")).inbox, [], "Host-Main owns none of these cards");
  assert.deepEqual((await checkIn(db, bot, "Host-CRM")).inbox.map((i) => i.card_id), [crm.id]);
  // Named to an agent that never registered: the card's owner is not registered either, so a coordinator gets it.
  assert.deepEqual((await checkIn(db, bot, "Lead")).inbox.map((i) => [i.card_id, i.to]), [[loose.id, null]]);
});

test("(b) an instruction leaves the inbox once an assistant writes on the card, changes it, or asks on it, and stays on the log", async () => {
  const { db } = fresh();
  await putAgent(db, person, { name: "Host-CRM", provider: "claude", roles: ["Engineer"] });
  const cards = [];
  for (const t of ["Changed", "Asked", "Written", "Untouched"]) cards.push(await createCard(db, bot, { title: t, lane: "staging", owner: "Host-CRM" }));
  for (const c of cards) await addNote(db, person, c.id, "Proceed with " + c.title + ".", { kind: "instruction" });
  assert.equal((await checkIn(db, bot, "Host-CRM")).inbox.length, 4);
  await updateCard(db, bot, cards[0].id, (await getCard(db, cards[0].id)).version, { action: "Ships in bundle 1752" });
  const { askPerson } = await import("../src/asks.js");
  await askPerson(db, bot, cards[1].id, [{ kind: "approval", text: "Approve CRM bundle 1752 for production", then: "It ships.", how: "Merges #1752 to main." }]);
  await addNote(db, bot, cards[2].id, "Done: proceeded, it is on staging.");
  assert.deepEqual((await checkIn(db, bot, "Host-CRM")).inbox.map((i) => i.card_id), [cards[3].id]);
  // Nothing is deleted: the instruction is still on the card's log.
  assert.ok((await getCard(db, cards[0].id)).log.some((l) => l.kind === "instruction" && /Proceed with Changed/.test(l.text)));
});

test("(c) the wake list and not_responding count only unhandled instructions for that agent", async () => {
  const { d, db } = fresh();
  const { notePoll, watchStatus } = await import("../src/watch.js");
  await putAgent(db, person, { name: "Host-CRM", provider: "claude", roles: ["Engineer"] });
  await putAgent(db, person, { name: "Host-Main", provider: "claude", roles: ["Operations"] });
  const c = await createCard(db, bot, { title: "Partner events", lane: "progress", owner: "Host-CRM", action: "Proceed" });
  await addNote(db, person, c.id, "Proceed.", { kind: "instruction" });
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-3 hours')").run();
  d.prepare("UPDATE card_log SET at = datetime('now', '-2 hours')").run();
  d.prepare("UPDATE cards SET updated_at = datetime('now', '-2 hours')").run();
  await notePoll(db, "tok", "Host-CRM,Host-Main", "box:1");
  let wake = await wakeList(db);
  assert.deepEqual(wake.agents.filter((a) => a.agent === "Host-CRM").flatMap((a) => a.items.map((i) => i.kind)), ["reply"]);
  assert.deepEqual((await watchStatus(db)).not_responding.map((x) => x.agent), ["Host-CRM"]);
  // Handled by a change on the card (it is now moving): nothing counts, and Host-Main was never counted for it.
  await updateCard(db, bot, c.id, (await getCard(db, c.id)).version, { action: "Proceeded: on staging" });
  wake = await wakeList(db);
  assert.deepEqual(wake.agents.filter((a) => a.agent === "Host-CRM").flatMap((a) => a.items.map((i) => i.kind)), []);
  assert.deepEqual((await watchStatus(db)).not_responding, []);
  assert.equal(wake.unrouted.count, 0);
});

test("an instruction nobody registered can take counts for the watcher only until a coordinator checks in after it", async () => {
  const { d, db } = fresh();
  await putAgent(db, person, { name: "Lead", provider: "claude", roles: ["Coordinator"] });
  const loose = await createCard(db, person, { title: "Tessa reply", lane: "queued", owner: "Business-CRM" });
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-1 hour')").run();
  await addNote(db, person, loose.id, "Add a follow-up task after a proposal.", { kind: "instruction", to: "Business-CRM" });
  assert.equal((await wakeList(db)).unrouted.count, 1);
  // The coordinator checks in and is handed it: the watcher stops counting it, though it stays in the coordinator's inbox.
  assert.deepEqual((await checkIn(db, bot, "Lead")).inbox.map((i) => i.card_id), [loose.id]);
  assert.equal((await wakeList(db)).unrouted.count, 0);
});

test("the last card done files one close-out card for the coordinator; the project closes only after the person approves it", async () => {
  const { db } = fresh();
  const { askPerson, answerAsk } = await import("../src/asks.js");
  await putAgent(db, person, { name: "Main", provider: "claude", roles: ["Coordinator"] });
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"] });
  const p = await createProject(db, person, { title: "Launch the check", brief: "Verify on production: a run completes." });
  await proposePlan(db, bot, p.id, 1, { cards: [{ title: "Build it", role: "Engineer" }, { title: "Ship it", role: "Engineer" }], agents: [{ agent: "Builder", role: "Engineer" }, { agent: "Main", role: "Coordinator" }] });
  const active = await approveProject(db, person, p.id, 2);
  const closeOuts = async () => (await getProject(db, p.id)).cards.filter((c) => c.ref === `closeout:${p.id}`);
  const [a, b] = active.cards;
  await updateCard(db, bot, a.id, a.version, { lane: "done" });
  assert.equal((await closeOuts()).length, 0, "a close-out card was filed while work was still open");
  await updateCard(db, bot, b.id, (await getCard(db, b.id)).version, { lane: "done" });
  const [c, ...extra] = await closeOuts();
  assert.ok(c, "no close-out card when the last card reached Done");
  assert.equal(extra.length, 0);
  assert.deepEqual([c.owner, c.lane, c.title], ["Main", "queued", 'Close out: verify "Launch the check"'], "the close-out card is not with the coordinator");
  assert.match(c.detail, /test plan from the project's brief/);
  // Moving a done card again does not file a second one.
  await updateCard(db, bot, b.id, (await getCard(db, b.id)).version, { lane: "queued" });
  await updateCard(db, bot, b.id, (await getCard(db, b.id)).version, { lane: "done" });
  assert.equal((await closeOuts()).length, 1, "a second close-out card was filed");
  // An assistant cannot close it, or the project, without the person's yes.
  await assert.rejects(updateCard(db, bot, c.id, c.version, { lane: "done" }), is(400, /approves closing the project/));
  await assert.rejects(updateProject(db, bot, p.id, (await getProject(db, p.id)).version, { status: "done" }), is(400, /close-out card/));
  const asked = await askPerson(db, bot, c.id, [{ kind: "approval", text: "Close the project Launch the check", then: "Main moves the close-out card to done and the project closes.", how: "A production run completed at 05:10Z with every check passing (run 42)." }]);
  await answerAsk(db, person, asked.asks[0].id, { approve: true });
  const now = await getCard(db, c.id);
  await updateCard(db, bot, c.id, now.version, { lane: "done" });
  assert.equal((await getProject(db, p.id)).status, "done", "the project did not close with its close-out card");
  assert.deepEqual((await listProjects(db, { status: "done" })).map((x) => x.title), ["Launch the check"]);
});

test("an assistant's line addressed to another agent reaches that agent once; a name typed in the text reaches nobody", async () => {
  const { d, db } = fresh();
  await putAgent(db, person, { name: "Codex Ads", provider: "codex", roles: ["Marketing"] });
  await putAgent(db, person, { name: "Host-Funnels", provider: "claude", roles: ["Engineer"] });
  const card = await createCard(db, bot, { title: "4. Tracking and consent", lane: "progress", owner: "Codex Ads", action: "Verify the provider checks" });
  await checkIn(db, bot, "Host-Funnels");
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-1 hour')").run();
  // The 13 Nov case: the name is in the text, the card stays with Codex, and Host-Funnels hears nothing.
  await addNote(db, bot, card.id, "Host-Funnels: please confirm the test-only method for lead conversion receipt.");
  assert.equal((await wakeList(db)).agents.some((a) => a.agent === "Host-Funnels"), false);
  // With to, it reaches Host-Funnels' inbox and the watcher, and the card stays with Codex.
  const line = await addNote(db, bot, card.id, "Please confirm the test-only method for lead conversion receipt.", { to: "Host-Funnels" });
  assert.deepEqual((await wakeList(db)).agents.filter((a) => a.agent === "Host-Funnels").map((a) => a.items.map((i) => i.card_id)), [[card.id]], "the watcher was not told");
  const first = await checkIn(db, bot, "Host-Funnels");
  assert.deepEqual(first.inbox.map((i) => [i.instruction_id, i.from_assistant, i.card_owner]), [[line.id, true, "Codex Ads"]], "the addressed line is not in its inbox");
  assert.equal((await checkIn(db, bot, "Host-Funnels")).inbox.length, 0, "the line was shown again after it was delivered");
  assert.equal((await getCard(db, card.id)).owner, "Codex Ads");
  await assert.rejects(addNote(db, bot, card.id, "Hello there, Ghost.", { to: "Ghost" }), is(400, /no agent named Ghost/));
  await assert.rejects(addNote(db, person, card.id, "A person's note to an agent.", { to: "Host-Funnels" }), is(400, /instruction or an assistant's note/));
});

test("a new project waiting for a plan nudges every coordinator at once, then every hour until one plans it", async () => {
  const { d, db } = fresh();
  await putAgent(db, person, { name: "Main", provider: "claude", roles: ["Coordinator"] });
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"] });
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-10 minutes')").run();
  const p = await createProject(db, person, { title: "Convert a proposal to an agreement", brief: "Accepted proposals become agreements." });
  const items = (w, name) => (w.agents.find((a) => a.agent === name) || { items: [] }).items;
  let w = await wakeList(db);
  assert.deepEqual(items(w, "Main").map((i) => [i.kind, i.project_id]), [["plan", p.id]], "the coordinator was not told about the new project");
  assert.deepEqual(items(w, "Builder"), [], "an engineer was told to plan a project");
  // Once the coordinator has seen it and an hour passes with no plan, it counts again.
  await checkIn(db, bot, "Main");
  assert.deepEqual(items(await wakeList(db), "Main"), []);
  d.prepare("UPDATE projects SET created_at = datetime('now', '-2 hours')").run();
  assert.deepEqual(items(await wakeList(db), "Main").map((i) => i.kind), ["unplanned"]);
  // A proposed plan stops it.
  await proposePlan(db, bot, p.id, 1, { cards: [{ title: "Build the agreement step", role: "Engineer" }] });
  assert.deepEqual(items(await wakeList(db), "Main"), []);
  // Nor do the plan's cards, waiting in the Inbox for the person's approval: there is nothing to sort until then (P102).
  // Before, this passed or failed by which second the clock was in.
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-2 hours')").run();
  d.prepare("UPDATE cards SET created_at = datetime('now', '-90 minutes')").run();
  assert.deepEqual(items(await wakeList(db), "Main"), [], "coordinators were nudged to sort cards that wait for the plan's approval");
});

test("an addressed line clears when another assistant writes on its card, never by the sender's own later lines", async () => {
  const { d, db } = fresh();
  await putAgent(db, person, { name: "Lead-Main", provider: "claude", roles: ["Coordinator"] });
  await putAgent(db, person, { name: "Host-CRM", provider: "claude", roles: ["Engineer"] });
  const sender = { name: "sam via Claude Code (brain)", kind: "assistant" }, main = { name: "sam via Claude", kind: "assistant" };
  const card = await createCard(db, sender, { title: "Check v3 spec", lane: "progress", owner: "Host-CRM", action: "Wait for the spec" });
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-1 hour')").run();
  const line = await addNote(db, sender, card.id, "Please share the spec artifact or paste the six decisions here.", { to: "Lead-Main" });
  const waiting = async () => (await wakeList(db)).agents.filter((a) => a.agent === "Lead-Main").flatMap((a) => a.items.map((i) => i.card_id));
  assert.deepEqual(await waiting(), [card.id]);
  // The sender keeps writing: the handoff stays.
  await addNote(db, sender, card.id, "Also: the CRM side is ready whenever the decisions land.");
  assert.deepEqual(await waiting(), [card.id], "the sender's own line cleared its handoff");
  // The 13 Nov case: the addressee answers on the card without checking in. That clears it.
  await addNote(db, main, card.id, "Asked Sam to share it; nothing else for me to do here.");
  assert.deepEqual(await waiting(), [], "an answer on the card did not clear the addressed line");
  assert.equal((await inbox(db, { agent: "Lead-Main", since: "" })).some((i) => i.instruction_id === line.id), false);
});

// Card d4021b6c: every Claude session on one account writes as "sam@northwindit.com via Claude", so a rule that compares
// actor strings took the addressee for the sender. Instructions 7568 and 7569 stayed in Business-Main's inbox after it
// wrote on both cards. A write that names its agent is matched by that name.
test("an addressed line clears when the addressed agent acts on the card, even on the sender's account", async () => {
  const { d, db } = fresh();
  for (const name of ["Business-Main", "Business-CRM-Page", "Business-Desk"]) await putAgent(db, person, { name, provider: "claude", roles: ["Engineer"] });
  const who = { tenant: "northwind", actor: "sam@northwindit.com via Claude", scope: "cards" };
  let n = 0;
  const call = async (name, args) => {
    const r = await mcp(db, who, { jsonrpc: "2.0", id: ++n, method: "tools/call", params: { name, arguments: args } });
    assert.ok(!r.result.isError, r.result.content[0].text);
    return JSON.parse(r.result.content[0].text);
  };
  const card = await createCard(db, person, { title: "CRM page", lane: "progress", owner: "Business-CRM-Page", action: "Build it" });
  const other = await createCard(db, person, { title: "NorthwindIT", lane: "progress", owner: "Business-Desk", action: "Build it" });
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-1 hour')").run();
  const mine = async () => (await inbox(db, { agent: "Business-Main", since: "" })).map((i) => i.card_id);
  const waking = async () => (await wakeList(db)).agents.filter((a) => a.agent === "Business-Main").flatMap((a) => a.items.map((i) => i.card_id));

  await call("add_log", { id: card.id, agent: "Business-CRM-Page", text: "Please confirm the page copy.", to: "Business-Main" });
  await call("add_log", { id: other.id, agent: "Business-Desk", text: "Please confirm the release.", to: "Business-Main" });
  assert.deepEqual(await mine(), [card.id, other.id]);
  // The sender keeps writing under its own name: the line stays.
  await call("add_log", { id: card.id, agent: "Business-CRM-Page", text: "Still waiting on the copy." });
  assert.deepEqual(await mine(), [card.id, other.id], "the sender's own line cleared it");
  // A third agent on the same account writing on the card is not the addressee: the line stays.
  await call("add_log", { id: card.id, agent: "Business-Desk", text: "Noted, not mine." });
  assert.deepEqual(await mine(), [card.id, other.id], "a third agent's line cleared it");
  // The addressee answers on one card, and asks a person on the other. Same actor string as both senders.
  await call("add_log", { id: card.id, agent: "Business-Main", text: "Copy confirmed." });
  assert.deepEqual(await mine(), [other.id], "the addressee's line did not clear it");
  assert.equal(d.prepare("SELECT agent FROM card_log WHERE card_id = ? ORDER BY id DESC").get(card.id).agent, "Business-Main", "the writing agent is not recorded on the line");
  await call("ask_person", { card_id: other.id, agent: "Business-Main", asks: [{ kind: "approval", text: "Approve the NorthwindIT release to production", how: "Merges the release pull request into main and deploys it", then: "The release deploys and I check the live site" }] });
  assert.deepEqual(await mine(), [], "the addressee's ask did not clear it");
  assert.deepEqual(await waking(), []);

  // update_card clears it too.
  const third = await call("add_log", { id: card.id, agent: "Business-CRM-Page", text: "One more thing to look at.", to: "Business-Main" });
  assert.deepEqual(await mine(), [card.id]);
  const now = await getCard(db, card.id);
  await call("update_card", { id: card.id, agent: "Business-Main", if_version: now.version, patch: { action: "Look at the one more thing" } });
  assert.deepEqual(await mine(), [], "the addressee's change did not clear it");
  assert.ok(third.id);

  // A name that is not a registered agent is refused, so a typo cannot pass as somebody.
  const r = await mcp(db, who, { jsonrpc: "2.0", id: ++n, method: "tools/call", params: { name: "add_log", arguments: { id: card.id, agent: "Ghost", text: "Hello." } } });
  assert.match(r.result.content[0].text, /no agent named Ghost/);
});

test("a person's answer goes to the agent that asked, and only that agent acting on the card clears it", async () => {
  const { d, db } = fresh();
  for (const name of ["Business-Main", "Business-CRM-Page"]) await putAgent(db, person, { name, provider: "claude", roles: ["Engineer"] });
  const main = { name: "sam@northwindit.com via Claude", kind: "assistant", agent: "Business-Main" };
  const page = { name: "sam@northwindit.com via Claude", kind: "assistant", agent: "Business-CRM-Page" };
  const card = await createCard(db, page, { title: "CRM page", lane: "progress", owner: "Business-CRM-Page", action: "Build it" });
  const asked = await askPerson(db, main, card.id, [{ kind: "action", text: "Turn on the proposal email in the CRM settings", how: "1. Open settings\n2. Turn on proposal email", then: "I send the first proposal" }]);
  await answerAsk(db, person, asked.asks[0].id, { done: true });
  const forMain = async () => (await inbox(db, { agent: "Business-Main" })).map((i) => i.card_id);
  assert.deepEqual(await forMain(), [card.id], "the answer did not reach the agent that asked");
  assert.deepEqual((await inbox(db, { agent: "Business-CRM-Page" })).map((i) => i.card_id), [], "the answer went to the owner, not the asker");
  // The owner writing on its own card does not take the asker's answer away.
  await addNote(db, page, card.id, "Working on the layout.");
  assert.deepEqual(await forMain(), [card.id], "another agent's line cleared the asker's answer");
  await addNote(db, main, card.id, "Proposal email is on; sending the first one.");
  assert.deepEqual(await forMain(), []);
  assert.ok(d);
});

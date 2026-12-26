// P243 (Sam, 19 Dec 2026, on a proposed project): "For projects, I need to be able to modify something before
// approving. It shouldn't just be "approve the full project plan." I should be able to submit feedback to it if I
// need anything changed." A person can now send a proposed plan back with what to change. The project goes back to
// a draft with the feedback on it, the coordinator who proposed it is handed it again with the feedback, and it
// proposes again (changing the proposed cards, with or without new ones) before the person approves.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { putAgent, createProject, proposePlan, approveProject, getProject, sendPlanBack, checkIn } from "../src/work.js";
import { BOARD_JS } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" };
const main = { name: "sam via Claude", kind: "assistant", agent: "Main" };
const other = { name: "sam via Claude", kind: "assistant", agent: "Other" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };

async function setup() {
  const { env } = world(); const db = tenantDb(env.DB, "acme");
  await putAgent(db, person, { name: "Main", provider: "claude", roles: ["Coordinator"] });
  await putAgent(db, person, { name: "Other", provider: "claude", roles: ["Coordinator"] });
  const p = await createProject(db, person, { title: "Funnel" });
  const planned = await proposePlan(db, main, p.id, 1, { cards: [{ title: "Ads", role: "Engineer" }, { title: "Form", role: "Engineer" }] });
  return { db, p: planned };
}

test("a person sends a proposed plan back with what to change, and the proposer is handed it again", async () => {
  const { db, p } = await setup();
  await assert.rejects(sendPlanBack(db, main, p.id, p.version, "drop the ads card"), is(403, /only a person/));
  await assert.rejects(sendPlanBack(db, person, p.id, p.version, "   "), is(400, /what to change/));
  const back = await sendPlanBack(db, person, p.id, p.version, "Remove Codex and use a Claude marketing session.");
  assert.equal(back.status, "draft");
  assert.equal(back.plan_feedback, "Remove Codex and use a Claude marketing session.");
  assert.equal(back.plan_feedback_by, "sam");
  assert.equal(back.coordinator, "Main", "the coordinator that proposed it gets it back");
  await assert.rejects(approveProject(db, person, p.id, back.version), is(400, /no plan to approve/));
  // The proposer sees the feedback and the cards it already proposed; another coordinator does not get it.
  const mine = await checkIn(db, main, "Main");
  const todo = mine.projects_to_plan.find((x) => x.id === p.id);
  assert.equal(todo.plan_feedback, "Remove Codex and use a Claude marketing session.");
  assert.deepEqual(todo.proposed_cards.map((c) => c.title).sort(), ["Ads", "Form"]);
  assert.match(mine.do_now, /sent a plan back/);
  assert.ok(!(await checkIn(db, other, "Other")).projects_to_plan.some((x) => x.id === p.id));
  // It proposes again with no new cards (it changed the ones it had), and the person approves.
  const again = await proposePlan(db, main, p.id, back.version, { cards: [] });
  assert.equal(again.status, "proposed");
  assert.equal(again.plan_feedback, "Remove Codex and use a Claude marketing session.", "the request stays on show beside the revised plan");
  const on = await approveProject(db, person, p.id, again.version);
  assert.equal(on.status, "active");
  assert.equal(on.plan_feedback, null, "approved: nothing is left to change");
});

test("a first plan still needs cards, and only a proposed plan is sent back", async () => {
  const { env } = world(); const db = tenantDb(env.DB, "acme");
  await putAgent(db, person, { name: "Main", provider: "claude", roles: ["Coordinator"] });
  const p = await createProject(db, person, { title: "Empty" });
  await assert.rejects(proposePlan(db, main, p.id, 1, { cards: [] }), is(400, /cards/));
  await assert.rejects(sendPlanBack(db, person, p.id, 1, "change it"), is(400, /no plan/));
});

test("the project page has a box to send the plan back beside Approve", () => {
  const at = BOARD_JS.indexOf("async function drawProject(");
  const page = BOARD_JS.slice(at, at + 9000);
  assert.match(page, /text: "Send back with changes"/);
  assert.match(page, /set\("\/feedback", \{ if_version: p\.version, text: /);
  assert.match(page, /p\.plan_feedback/);
  new Function(BOARD_JS);
});

// P244 (19 Dec): Sam asked to take Codex off a project. A revised plan's agents list is the whole team, so an
// agent left out of it is taken off the project. A first plan only adds.
test("a revised plan names the whole team, and an agent left out is taken off", async () => {
  const { db, p } = await setup();
  await putAgent(db, person, { name: "Codex", provider: "codex", roles: ["Marketing"] });
  await putAgent(db, person, { name: "Writer", provider: "claude", roles: ["Marketing"] });
  const back = await sendPlanBack(db, person, p.id, p.version, "Remove Codex.");
  const withCodex = await proposePlan(db, main, p.id, back.version, { cards: [], agents: [{ agent: "Codex", role: "Marketing" }, { agent: "Main", role: "Coordinator" }] });
  assert.deepEqual(withCodex.agents.map((a) => a.name).sort(), ["Codex", "Main"]);
  const again = await sendPlanBack(db, person, p.id, withCodex.version, "Remove Codex, use Writer.");
  const fixed = await proposePlan(db, main, p.id, again.version, { cards: [], agents: [{ agent: "Writer", role: "Marketing" }, { agent: "Main", role: "Coordinator" }] });
  assert.deepEqual(fixed.agents.map((a) => a.name).sort(), ["Main", "Writer"]);
});

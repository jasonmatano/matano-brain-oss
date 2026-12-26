// P125 (card 9fb04b4f, audit item 13): the project form gains a coordinator. A project can name the coordinator who
// plans it; then only that coordinator is handed the draft at check-in and woken for it. Without one, any coordinator.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { putAgent, createProject, updateProject, checkIn, wakeList } from "../src/work.js";
import { BOARD_JS } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };

test("a project names its coordinator, and only that one is handed the draft", async () => {
  const { d, env } = world(); const db = tenantDb(env.DB, "northwind");
  await putAgent(db, person, { name: "Lead A", provider: "claude", roles: ["Coordinator"] });
  await putAgent(db, person, { name: "Lead B", provider: "claude", roles: ["Coordinator"] });
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"] });
  await assert.rejects(createProject(db, person, { title: "x", coordinator: "Builder" }), is(400, /not a coordinator/));
  await assert.rejects(createProject(db, person, { title: "x", coordinator: "Ghost" }), is(400, /no agent named Ghost/));
  const mine = await createProject(db, person, { title: "For A", coordinator: "Lead A" });
  assert.equal(mine.coordinator, "Lead A");
  await createProject(db, person, { title: "Anyone" });
  const plans = async (name) => ((await checkIn(db, { name, kind: "assistant" }, name)).projects_to_plan || []).map((p) => p.title).sort();
  assert.deepEqual(await plans("Lead A"), ["Anyone", "For A"]);
  assert.deepEqual(await plans("Lead B"), ["Anyone"]);
  d.prepare("UPDATE agents SET last_seen_at = '2026-01-01 00:00:00'").run();
  const wake = await wakeList(db);
  const planFor = (n) => (wake.agents.find((a) => a.agent === n)?.items || []).filter((i) => i.project_id === mine.id).length;
  assert.equal(planFor("Lead A"), 1); assert.equal(planFor("Lead B"), 0);
  assert.equal((await updateProject(db, person, mine.id, mine.version, { coordinator: null })).coordinator, null);
});

test("the Start a project form has a coordinator picker", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("async function drawProjects("), BOARD_JS.indexOf("async function drawProject("));
  assert.match(fn, /el\("option", \{ value: "", text: "Any coordinator" \}\)/);
  assert.match(fn, /if \(coord\.value\) body\.coordinator = coord\.value;/);
});

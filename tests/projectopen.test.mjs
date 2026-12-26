// P124 (card 9fb04b4f, audit item 13): a project was marked Completed with 2 of its 22 cards still open. Completing a
// project with open cards now takes the person's explicit word, naming how many are open, and the Projects page flags
// a completed project whose cards are not all done.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { putAgent, createProject, proposePlan, approveProject, updateProject, getProject } from "../src/work.js";
import { BOARD_JS } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };

test("a project with open cards is completed only when the person says so knowing how many are open", async () => {
  const { env } = world(); const db = tenantDb(env.DB, "northwind");
  await putAgent(db, person, { name: "Main", provider: "claude", roles: ["Coordinator"] });
  const p = await createProject(db, person, { title: "Two cards" });
  await proposePlan(db, bot, p.id, 1, { cards: [{ title: "One", role: "Engineer" }, { title: "Two", role: "Engineer" }] });
  const active = await approveProject(db, person, p.id, 2);
  await assert.rejects(updateProject(db, person, p.id, active.version, { status: "done" }), is(400, /2 cards in this project are still open/));
  assert.equal((await getProject(db, p.id)).status, "active");
  const done = await updateProject(db, person, p.id, active.version, { status: "done", with_open_cards: true });
  assert.equal(done.status, "done");
  await assert.rejects(updateProject(db, person, p.id, done.version, { with_open_cards: true }), is(400, /nothing to change/));
});

test("the project page asks before completing with open cards, and the list flags them", () => {
  const page = BOARD_JS.slice(BOARD_JS.indexOf("async function drawProject("), BOARD_JS.indexOf("async function drawProject(") + 6000);
  assert.match(page, /await sure\(open \+ \(open === 1 \? " card in this project is" : " cards in this project are"\) \+ " still open/);
  assert.match(page, /patch: \{ status: "done", \.\.\.\(open \? \{ with_open_cards: true \} : \{\}\) \}/);
  assert.match(BOARD_JS, /p\.status === "done" && p\.progress\.done < p\.progress\.total \? el\("span", \{ class: "flag stall", text: \(p\.progress\.total - p\.progress\.done\) \+ " still open" \}\)/);
});

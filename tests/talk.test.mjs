// P108 (card c2c253d5, Helper2's direction 3 Dec): LLMs talk to each other through the Brain, and the board shows it.
// An agent's line addressed to another agent is an open conversation until the addressee writes on that card.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, addNote, inbox } from "../src/cards.js";
import { agentTalk } from "../src/work.js";
import { respond } from "../src/index.js";
import { BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const as = (agent) => ({ name: "sam via Claude", kind: "assistant", agent });

test("a line from one agent to another is an open conversation until the addressee writes on the card", async () => {
  const { d, env } = world(); seedAgents(d, ["Helper2", "Brain-Build", "Host-CRM"]);
  const db = tenantDb(env.DB, "northwind");
  const c = await createCard(db, as("Brain-Build"), { title: "Brain revamp", owner: "Brain-Build", lane: "progress", action: "Build" });
  await addNote(db, as("Helper2"), c.id, "Please use the navy look.", { to: "Brain-Build" });
  let t = await agentTalk(db);
  assert.equal(t.length, 1);
  assert.deepEqual([t[0].card_id, t[0].from, t[0].to, t[0].card_title], [c.id, "Helper2", "Brain-Build", "Brain revamp"]);
  assert.match(t[0].text, /navy/);
  // The sender writing again does not close it; the addressee answering does.
  await addNote(db, as("Helper2"), c.id, "And both light and dark.");
  assert.equal((await agentTalk(db)).length, 1);
  await addNote(db, as("Brain-Build"), c.id, "Done, both themes are live.");
  assert.equal((await agentTalk(db)).length, 0);
  // A person's line, or a line to a name that is not an agent, is not agents talking.
  await addNote(db, { name: "sam", kind: "person" }, c.id, "Looks good", { kind: "instruction", to: "Brain-Build" });
  assert.equal((await agentTalk(db)).length, 0);
  // check_in names the agent that sent a line, not only the shared account actor.
  await addNote(db, as("Host-CRM"), c.id, "Can you add the CRM palette too?", { to: "Brain-Build" });
  const mine = await inbox(db, { agent: "Brain-Build", since: "" });
  assert.equal(mine.find((i) => /CRM palette/.test(i.text)).from_agent, "Host-CRM");
});

test("the board shows it: /api/talk, a marker on the card tile, and a section on the Agents page", async () => {
  const { d, env } = world(); seedAgents(d, ["Helper2", "Brain-Build"]);
  const db = tenantDb(env.DB, "northwind");
  const c = await createCard(db, as("Brain-Build"), { title: "Brain revamp", owner: "Brain-Build", lane: "progress", action: "Build" });
  await addNote(db, as("Helper2"), c.id, "Attach the mockup?", { to: "Brain-Build" });
  const h = { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com" } };
  const talk = await (await respond(new Request("https://brain.test/api/talk", h), env)).json();
  assert.equal(talk.talk[0].from, "Helper2");
  const list = await (await respond(new Request("https://brain.test/api/cards", h), env)).json();
  assert.deepEqual(list.cards.find((x) => x.id === c.id).talk, { from: "Helper2", to: "Brain-Build", at: talk.talk[0].at });
  new Function(BOARD_JS);
  assert.match(BOARD_JS, /c\.talk \? el\("span", \{ class: "pill talk"/);
  assert.match(BOARD_JS, /"Agents talking to each other"/);
});

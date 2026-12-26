// P113 (Sam's Dec 3 review on card 9fb04b4f, "alive and summarized"): a Today so far strip near the top of the board,
// one line per event (who, what, which card, when in Eastern time), newest first, updating as work happens.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, updateCard, getCard } from "../src/cards.js";
import { todayActivity } from "../src/work.js";
import { respond } from "../src/index.js";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const as = (agent) => ({ name: "sam via Claude", kind: "assistant", agent });

test("today's moves, filings and finishes, newest first, each with who did it and the card", async () => {
  const { d, env } = world(); seedAgents(d, ["Brain-Build", "Host-CRM"]);
  const db = tenantDb(env.DB, "northwind");
  const a = await createCard(db, as("Brain-Build"), { title: "Navy theme", owner: "Brain-Build", lane: "progress", action: "Build" });
  let c = await getCard(db, a.id);
  await updateCard(db, as("Brain-Build"), a.id, c.version, { lane: "done", summary: "Shipped" });
  const b = await createCard(db, as("Host-CRM"), { title: "Dial campaigns", owner: "Host-CRM", lane: "queued", action: "Build" });
  c = await getCard(db, b.id);
  await updateCard(db, as("Host-CRM"), b.id, c.version, { lane: "progress", action: "Building" });
  // Yesterday's work is not today's.
  d.prepare("INSERT INTO events (tenant_id, card_id, actor, actor_kind, kind, changes_json, state, at, agent) VALUES ('northwind', ?, 'x', 'assistant', 'update', '{\"lane\":[\"queued\",\"done\"]}', 'done', datetime('now', '-2 days'), 'Old')").run(b.id);
  const t = await todayActivity(db);
  assert.deepEqual(t.map((x) => [x.who, x.what, x.card_title]), [
    ["Host-CRM", "started", "Dial campaigns"],
    ["Host-CRM", "filed", "Dial campaigns"],
    ["Brain-Build", "finished", "Navy theme"],
    ["Brain-Build", "filed", "Navy theme"],
  ]);
  assert.ok(t.every((x) => x.card_id && x.at));
});

test("the Worker and the board carry it", async () => {
  const { env } = world();
  const r = await respond(new Request("https://brain.test/api/today", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com" } }), env);
  assert.equal(r.status, 200);
  assert.ok(Array.isArray((await r.json()).today));
  new Function(BOARD_JS);
  assert.match(BOARD_HTML, /id="today"/);
  assert.match(BOARD_JS, /async function drawToday\(/);
  assert.match(BOARD_JS, /"Today so far"/);
});

// P240 (Helper, 16 Dec): the count fell through the evening (176, 174, 171). The newest 300 creates and updates
// were read and the moves picked out after, so once plain edits passed 300 the day's first moves dropped off.
test("plain edits never push the day's first moves out of the count", async () => {
  const { d, env } = world(); seedAgents(d, ["Brain-Build"]);
  const db = tenantDb(env.DB, "northwind");
  const a = await createCard(db, as("Brain-Build"), { title: "Early move", owner: "Brain-Build", lane: "progress", action: "Build" });
  const ins = d.prepare("INSERT INTO events (tenant_id, card_id, actor, actor_kind, kind, changes_json, state, at, agent) VALUES ('northwind', ?, 'x', 'assistant', 'update', '{\"action\":[\"a\",\"b\"]}', 'done', datetime('now'), 'Brain-Build')");
  for (let i = 0; i < 320; i++) ins.run(a.id);
  const t = await todayActivity(db);
  assert.deepEqual(t.map((x) => [x.what, x.card_title]), [["filed", "Early move"]]);
});

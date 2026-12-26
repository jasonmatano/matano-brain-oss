// P134 (card 2c75be9e, second brain): an idea that is worth doing becomes work in one click. Start it files a new card
// in the Inbox from the idea, and the idea says where it went. An idea starts once.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { getCard, createCard } from "../src/cards.js";
import { sendIdea, listIdeas, startIdea } from "../src/ideas.js";
import { respond } from "../src/index.js";
import { BOARD_JS } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" };

test("Start it files the idea as an Inbox card, once, and the idea links to it", async () => {
  const { env } = world();
  const db = tenantDb(env.DB, "northwind");
  const idea = await sendIdea(db, person, { text: "A QR code on every restaurant mailer that opens the sample site" });
  const got = await startIdea(db, person, idea.card_id);
  const work = await getCard(db, got.card_id);
  assert.equal(work.lane, "inbox");
  assert.equal(work.title, "A QR code on every restaurant mailer that opens the sample site");
  assert.notEqual(work.area, "Idea");
  assert.match(work.detail, /Started from the idea \/cards\//);
  const [listed] = await listIdeas(db);
  assert.equal(listed.started, got.card_id);
  await assert.rejects(() => startIdea(db, person, idea.card_id), (e) => e.status === 409);
  const plain = await createCard(db, person, { title: "Not an idea" });
  await assert.rejects(() => startIdea(db, person, plain.id), (e) => e.status === 404);
});

test("the Worker and the Ideas page carry Start it", async () => {
  const { env } = world();
  const db = tenantDb(env.DB, "northwind");
  const idea = await sendIdea(db, person, { text: "Weekly digest email of what the Brain finished" });
  const h = { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com", "content-type": "application/json" };
  const r = await respond(new Request("https://brain.test/api/ideas/" + idea.card_id + "/start", { method: "POST", headers: h, body: "{}" }), env);
  assert.equal(r.status, 201);
  assert.match(BOARD_JS, /api\("\/api\/ideas\/" \+ encodeURIComponent\(i\.card_id\) \+ "\/start", \{ method: "POST", body: \{\} \}\)/);
  assert.match(BOARD_JS, /text: "Start it"/);
  assert.match(BOARD_JS, /i\.started \? link\("\/cards\/" \+ encodeURIComponent\(i\.started\), "Started as a card"/);
});

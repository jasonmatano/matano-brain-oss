// P220 (card ae1dff3e): Ask the Brain. Sam, 11 Dec: a chat bubble in the corner where he asks a status question
// ("are our @northwinditsupport.com mailboxes being warmed yet", "status of the GTS 2.0 iOS build") and gets an answer
// right away. He chose "Claude answers from the board": the matching cards, their latest lines, open asks and what
// the workspace knows go to Claude, which answers in a sentence or two with the cards it used.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, addNote } from "../src/cards.js";
import { askBrain, keywordsOf } from "../src/askbrain.js";
import { respond } from "../src/index.js";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const me = { name: "sam@northwindit.com", kind: "person" };
const bot = (agent) => ({ name: "sam via Claude", kind: "assistant", agent });

async function seeded() {
  const { d, env } = world(); seedAgents(d, ["Host-CRM", "Host-Gallery"]);
  const db = tenantDb(env.DB, "northwind");
  const warm = await createCard(db, bot("Host-CRM"), { title: "Warm the northwinditsupport.com Microsoft mailboxes", area: "Outreach", owner: "Host-CRM", lane: "progress", action: "Warming in Instantly, day 4 of 14" });
  await addNote(db, bot("Host-CRM"), warm.id, "Warmup is on for sam@ and reports@, internal warming started 8 Dec.");
  const gts = await createCard(db, bot("Host-Gallery"), { title: "Gallery Site 2.0 iOS build", area: "Gallery Site", owner: "Host-Gallery", lane: "staging", action: "TestFlight build 212 waits for review" });
  await createCard(db, me, { title: "Order printer toner", lane: "backlog" });
  return { d, env, db, warm, gts };
}

// A stand-in for the Claude API that records what it was sent.
function claude(reply, status = 200) {
  const sent = [];
  const fn = async (url, init) => { sent.push({ url, init, body: JSON.parse(init.body) }); return new Response(JSON.stringify(reply), { status, headers: { "content-type": "application/json" } }); };
  return { fn, sent };
}

test("a question's words, without the filler", () => {
  assert.deepEqual(keywordsOf("Are our Microsoft @northwinditsupport.com email addresses being warmed internally yet?"),
    ["microsoft", "northwinditsupport", "email", "addresses", "warmed", "internally"]);
  assert.deepEqual(keywordsOf("what's the status of the get this lamp 2.0 iOS build"), ["lamp", "ios", "build"]);
});

test("the matching cards, their lines and the question go to Claude, and its answer comes back with the cards it named", async () => {
  const { env, db, warm } = await seeded();
  env.ANTHROPIC_API_KEY = "test-key";
  const c = claude({ stop_reason: "end_turn", content: [{ type: "text", text: `Yes. Warming started 8 Dec and is on day 4 of 14 [card ${warm.id.slice(0, 8)}].` }] });
  const r = await askBrain(env, db, "are our northwinditsupport.com mailboxes being warmed yet?", { fetchFn: c.fn });
  assert.equal(c.sent.length, 1);
  assert.equal(c.sent[0].url, "https://api.anthropic.com/v1/messages");
  assert.equal(c.sent[0].init.headers["x-api-key"], "test-key");
  const prompt = c.sent[0].body.messages[0].content;
  assert.match(prompt, /are our northwinditsupport\.com mailboxes being warmed yet\?/);
  assert.match(prompt, /Warm the northwinditsupport\.com Microsoft mailboxes/);
  assert.match(prompt, /Working/, "the lane goes by the name the board shows");
  assert.match(prompt, /internal warming started 8 Dec/, "the card's latest lines go too");
  assert.doesNotMatch(prompt, /Order printer toner/, "a card that matches nothing stays out");
  assert.equal(r.answered, true);
  assert.match(r.answer, /day 4 of 14/);
  assert.equal(r.sources[0].id, warm.id);
  assert.equal(r.sources[0].lane, "progress");
});

test("nothing matching is said plainly, and Claude is not paid to say so", async () => {
  const { env, db } = await seeded();
  env.ANTHROPIC_API_KEY = "test-key";
  const c = claude({ content: [] });
  const r = await askBrain(env, db, "how is the zeppelin hangar renovation going", { fetchFn: c.fn });
  assert.equal(c.sent.length, 0);
  assert.equal(r.answered, false);
  assert.deepEqual(r.sources, []);
  assert.match(r.answer, /Nothing on the board matches/);
});

test("without the key, or when Claude fails, the closest cards still come back with their lanes", async () => {
  const { env, db, gts } = await seeded();
  let r = await askBrain(env, db, "status of the get this lamp 2.0 iOS build", { fetchFn: async () => { throw new Error("no call expected"); } });
  assert.equal(r.answered, false);
  assert.equal(r.sources[0].id, gts.id);
  assert.match(r.answer, /closest cards/);
  env.ANTHROPIC_API_KEY = "test-key";
  r = await askBrain(env, db, "status of the get this lamp 2.0 iOS build", { fetchFn: claude({ error: "overloaded" }, 529).fn });
  assert.equal(r.answered, false);
  assert.equal(r.sources[0].id, gts.id);
});

test("the answer carries no dashes, and a question must have words in it", async () => {
  const { env, db, gts } = await seeded();
  env.ANTHROPIC_API_KEY = "test-key";
  const r = await askBrain(env, db, "iOS build status", { fetchFn: claude({ content: [{ type: "text", text: `Built \u2014 waiting on review [card ${gts.id.slice(0, 8)}].` }] }).fn });
  assert.doesNotMatch(r.answer, /[\u2013\u2014]/);
  await assert.rejects(askBrain(env, db, "  ", {}), /ask a question/);
  await assert.rejects(askBrain(env, db, "x".repeat(600), {}), /shorter/);
});

test("the Worker answers a person at /api/ask, and refuses an assistant's token", async () => {
  const { env } = await seeded();
  const post = (role) => respond(new Request("https://brain.test/api/ask", { method: "POST", headers: { "content-type": "application/json", "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com", "x-brain-role": role }, body: JSON.stringify({ q: "iOS build" }) }), env);
  const r = await post("owner");
  assert.equal(r.status, 200);
  const b = await r.json();
  assert.ok(Array.isArray(b.sources) && b.sources.length);
  assert.equal((await post("assistant")).status, 403);
});

test("the board has the corner button and its sheet, and draws the answer as text", () => {
  new Function(BOARD_JS);
  assert.match(BOARD_HTML, /<button id="ask-btn"[^>]*aria-controls="ask"/);
  assert.match(BOARD_HTML, /<div id="ask" hidden role="dialog"/);
  assert.match(BOARD_HTML, /#ask-btn\{position:fixed;right:/);
  assert.match(BOARD_JS, /async function askTheBrain\(/);
  assert.match(BOARD_JS, /api\("\/api\/ask", \{ method: "POST"/);
  // The answer is never set as markup: card mentions become links built with el().
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function drawAnswer("), BOARD_JS.indexOf("async function askTheBrain("));
  assert.ok(fn.length > 50);
  assert.doesNotMatch(fn, /innerHTML/);
});

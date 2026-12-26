// P180 (card fd3f746b, Sam 5 Dec 05:58Z: "Build all three"). The Ideas section grows three ways:
// 1. Just keep it: an idea can be kept without a review. It is not given to a reviewer and asks nothing of anyone.
// 2. Themes: an idea has a theme: one of the workspace's businesses (Settings), Personal, or one typed. Nothing names a
//    customer in the product, so the list comes from Settings. The reviewer sets it with update_card; Sam can change it.
// 3. An Ideas map: one branch per theme, each idea a leaf, with lines to related ideas. Two ideas are linked once; a
//    link is never removed (append only, like the card log).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { getCard, updateCard } from "../src/cards.js";
import { putAgent, wakeList } from "../src/work.js";
import { sendIdea, listIdeas, linkIdeas } from "../src/ideas.js";
import { BOARD_JS } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" };
const reviewerBot = { name: "sam via Claude", kind: "assistant", agent: "Helper2" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("function " + name + "(")); return s.slice(0, s.indexOf("\n}\n") + 2); };
const fresh = async () => {
  const { d, env } = world();
  const db = tenantDb(env.DB, "northwind");
  await putAgent(db, person, { name: "Helper2", provider: "claude", roles: ["Reviewer"] });
  d.prepare("UPDATE agents SET last_seen_at = datetime('now')").run();
  return { d, env, db };
};

test("Just keep it: the idea is kept without a reviewer, asks nothing of anyone, and shows as kept", async () => {
  const { db } = await fresh();
  const kept = await sendIdea(db, person, { text: "A course on prompt design: worth a look later", keep: true });
  assert.equal(kept.owner, null);
  const card = await getCard(db, kept.card_id);
  assert.deepEqual([card.type, card.area, card.owner, card.lane], ["idea", "Idea", null, "backlog"]);
  const reviewed = await sendIdea(db, person, { text: "A client portal page for restaurants with their menu" });
  assert.equal(reviewed.owner, "Helper2");
  const list = await listIdeas(db);
  assert.deepEqual(list.map((i) => [i.title.slice(0, 8), i.kept]).sort(), [["A client", false], ["A course", true]]);
  assert.ok(!list.find((i) => i.kept).idea.includes("Kept"), "the kept marker shows in the idea text");
  const wake = (await wakeList(db)).agents.flatMap((a) => a.items.map((x) => x.card_id));
  assert.ok(!wake.includes(kept.card_id), "a kept idea woke somebody");
});

test("an idea has a theme: given when sent, set by the reviewer with update_card, changed by Sam; at most 40 characters", async () => {
  const { db } = await fresh();
  const a = await sendIdea(db, person, { text: "A dark mode for the Brain board", theme: "Brain" });
  assert.equal((await getCard(db, a.card_id)).theme, "Brain");
  await assert.rejects(sendIdea(db, person, { text: "Something with a very long theme name", theme: "x".repeat(41) }), is(400, /theme/));
  const b = await sendIdea(db, person, { text: "Restaurant menus that go straight into the POS" });
  assert.match((await getCard(db, b.card_id)).action, /theme/, "the reviewer is not told to set a theme");
  const v = (await getCard(db, b.card_id)).version;
  await updateCard(db, reviewerBot, b.card_id, v, { theme: "Northwind Digital" });
  await updateCard(db, person, b.card_id, v + 1, { theme: "Restaurants" });
  assert.deepEqual((await listIdeas(db)).map((i) => i.theme).sort(), ["Brain", "Restaurants"]);
  const src = readFileSync(new URL("../src/mcp.js", import.meta.url), "utf8");
  assert.match(src, /theme: \{ type: "string"/);
});

test("related ideas: linked once both ways, never to a card that is not an idea, and listed on each", async () => {
  const { db } = await fresh();
  const a = await sendIdea(db, person, { text: "Restaurant menus that go straight into the POS", keep: true });
  const b = await sendIdea(db, person, { text: "Online ordering for restaurant clients", keep: true });
  await linkIdeas(db, person, a.card_id, b.card_id);
  await linkIdeas(db, person, b.card_id, a.card_id);
  const list = await listIdeas(db);
  assert.deepEqual(list.find((i) => i.card_id === a.card_id).related, [b.card_id]);
  assert.deepEqual(list.find((i) => i.card_id === b.card_id).related, [a.card_id]);
  await assert.rejects(linkIdeas(db, person, a.card_id, a.card_id), is(400, /itself/));
  await assert.rejects(linkIdeas(db, person, a.card_id, "nope"), is(404));
  const log = (await getCard(db, a.card_id)).log.map((l) => l.text).join("\n");
  assert.match(log, /Related to the idea/);
});

test("over HTTP: keep, theme and link", async () => {
  const { env } = await fresh();
  const call = (path, body) => respond(new Request(`https://brain.test${path}`, {
    method: "POST", headers: { "content-type": "application/json", "x-brain-tenant": "northwind", "x-brain-actor": "sam", "x-brain-role": "owner" }, body: JSON.stringify(body),
  }), env);
  const a = await (await call("/api/ideas", { text: "Restaurant menus that go straight into the POS", keep: true, theme: "Northwind Digital" })).json();
  const b = await (await call("/api/ideas", { text: "Online ordering for restaurant clients", keep: true })).json();
  const r = await call("/api/ideas/" + a.idea.card_id + "/link", { to: b.idea.card_id });
  assert.equal(r.status, 200);
});

test("the Ideas page: Just keep it, a theme picker, and a List or Map switch drawn by the shared mind map", () => {
  const ideas = fn("drawIdeas");
  assert.match(ideas, /Just keep it/);
  assert.match(ideas, /keep: true/);
  assert.match(ideas, /st\.businesses/, "the themes do not come from the workspace's businesses");
  assert.match(ideas, /"Map"/);
  assert.match(BOARD_JS, /function mindMap\(/);
  assert.match(fn("drawMap"), /mindMap\(/);
  assert.match(fn("drawIdeaMap"), /mindMap\(/);
  assert.match(fn("mindMap"), /related/);
});

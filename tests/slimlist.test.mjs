// P144 (card 9fb04b4f, slow loads): the board's card list carried every card's detail (560KB of text in production
// on 3 Dec), which the board never reads from the list; a card's page reads its own. The board asks for a slim list.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { respond } from "../src/index.js";
import { BOARD_JS } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

test("slim=1 leaves detail out of the list; without it the list is as before", async () => {
  const { env } = world();
  const db = tenantDb(env.DB, "northwind");
  await createCard(db, { name: "sam", kind: "person" }, { title: "Long one", detail: "x".repeat(5000) });
  const h = { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com" };
  const slim = await (await respond(new Request("https://brain.test/api/cards?limit=1000&slim=1", { headers: h }), env)).json();
  const full = await (await respond(new Request("https://brain.test/api/cards?limit=1000", { headers: h }), env)).json();
  assert.equal(slim.cards[0].title, "Long one");
  assert.equal("detail" in slim.cards[0], false);
  assert.equal(full.cards[0].detail.length, 5000);
});

test("the board asks for the slim list, both early and on each load", () => {
  assert.equal((BOARD_JS.match(/"\/api\/cards\?limit=1000&slim=1"/g) || []).length, 2);
  assert.doesNotMatch(BOARD_JS, /"\/api\/cards\?limit=1000"[^&]/);
});

// P132 (card 2c75be9e, second brain): a card's page shows the notes and ideas that share its words, so what was
// written down about a piece of work is found from the work itself.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { writeNote, relatedTo } from "../src/notes.js";
import { sendIdea } from "../src/ideas.js";
import { respond } from "../src/index.js";
import { BOARD_JS } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" };

test("related finds notes and ideas sharing the card's words, best first, never the card itself", async () => {
  const { env } = world();
  const db = tenantDb(env.DB, "northwind"), other = tenantDb(env.DB, "acme");
  const card = await createCard(db, person, { title: "Restaurant mailer batch 3" });
  await writeNote(db, person, { text: "Mailer for the restaurant on Main Street needs a menu photo" });
  await writeNote(db, person, { text: "Restaurant called back" });
  await writeNote(db, person, { text: "Pick up groceries" });
  await writeNote(other, person, { text: "Restaurant mailer for another workspace" });
  const idea = await sendIdea(db, person, { text: "A restaurant mailer with a QR code to the new menu" });
  const r = await relatedTo(db, card.id);
  assert.deepEqual(r.notes.map((n) => n.text), ["Mailer for the restaurant on Main Street needs a menu photo"]);
  assert.deepEqual(r.ideas.map((i) => i.card_id), [idea.card_id]);
  // An idea's own page does not list itself.
  const self = await relatedTo(db, idea.card_id);
  assert.ok(!self.ideas.some((i) => i.card_id === idea.card_id));
  // A title with no words worth matching finds nothing rather than everything.
  const bare = await createCard(db, person, { title: "Do it now" });
  assert.deepEqual(await relatedTo(db, bare.id), { notes: [], ideas: [] });
  await assert.rejects(() => relatedTo(db, "nope"), (e) => e.status === 404);
});

test("the Worker serves related, and the card page shows it", async () => {
  const { env } = world();
  const db = tenantDb(env.DB, "northwind");
  const card = await createCard(db, person, { title: "Basic Care renewal for Max" });
  await writeNote(db, person, { text: "Max asked about the Basic Care renewal price" });
  const h = { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com" };
  const got = await (await respond(new Request("https://brain.test/api/cards/" + card.id + "/related", { headers: h }), env)).json();
  assert.equal(got.notes.length, 1);
  assert.match(BOARD_JS, /api\("\/api\/cards\/" \+ encodeURIComponent\(c\.id\) \+ "\/related"\)/);
  assert.match(BOARD_JS, /function relatedBlock\(c\)/);
  assert.match(BOARD_JS, /"Related notes and ideas"/);
});

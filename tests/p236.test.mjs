// P236 (card 6b92fe22): Business-Main asked Sam to approve "the new link preview image" with no picture on the ask
// or on the card, so Sam had nothing to look at. An ask about a picture now has to carry it, and an older ask that
// does not shows the pictures an assistant put on its card.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { askPerson, listAsks, cleanAsk } from "../src/asks.js";
import { putFileBase64 } from "../src/files.js";
import { BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
const preview = { kind: "approval", text: "Approve the new link preview image for quietlightstudio.com", how: "The picture texts and social posts show when someone shares the site. It goes live with pull request 2.", then: "Business-Main merges pull request 2 and the new preview goes live." };

test("an ask about a picture with no files is refused, and says how to attach it", () => {
  assert.throws(() => cleanAsk(preview), /attach_file/);
  for (const text of ["Approve the new logo for the site header", "Approve these three photos for the gallery page", "Approve the screenshot used in the help article"]) {
    assert.throws(() => cleanAsk({ ...preview, text }), /attach_file/, text);
  }
});

test("the same ask with its picture goes in, and so does an ask that only mentions a container image", () => {
  assert.ok(cleanAsk({ ...preview, files: ["f1"] }));
  assert.ok(cleanAsk({ ...preview, text: "Approve rebuilding the Docker image for the CRM worker", how: "Rebuild the container image with the new base and deploy it to staging only." }));
  assert.ok(cleanAsk({ ...preview, text: "Approve the new pricing page copy for the site", how: "The copy on the pricing page changes to the new wording, nothing else." }));
});

test("an open ask about a picture with no files shows the pictures an assistant put on its card", async () => {
  const { d, env } = world(); seedAgents(d, ["Main"]);
  const m = new Map(); env.FILES = { async put(k, body) { const b = new Uint8Array(await new Response(body).arrayBuffer()); m.set(k, b); return { size: b.length }; }, async get() { return null; }, async delete(k) { m.delete(k); } };
  const db = tenantDb(env.DB, "northwind");
  const c = await createCard(db, person, { title: "Quiet Light site" });
  // The person's own screenshot is not what the assistant is asking about.
  await putFileBase64(db, env, person, c.id, { name: "old.png", type: "image/png", data: PNG });
  const mine = await putFileBase64(db, env, bot, c.id, { name: "og-image.png", type: "image/png", data: PNG });
  const { asks: [a] } = await askPerson(db, bot, c.id, [{ ...preview, files: [mine.id] }]);
  // An ask from before this rule, with no files.
  d.prepare("UPDATE asks SET files_json = NULL WHERE id = ?").run(a.id);
  const [x] = await listAsks(db);
  assert.deepEqual(x.file_list.map((f) => f.id), [mine.id]);
  assert.equal(x.files_guessed, true);
  assert.equal((await listAsks(tenantDb(env.DB, "acme"))).length, 0);
});

test("the queue says the pictures were not picked by the asker", () => {
  assert.match(BOARD_JS, /x\.files_guessed \?/);
});

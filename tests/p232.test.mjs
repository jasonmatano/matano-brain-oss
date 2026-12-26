// P232 (card 7fd9284b, Helper log 26341): /queue took 20 to 85 seconds to load, because before it drew anything
// it read the whole card (every log line) for each open "Do" ask, only to tick the steps already done. The asks now
// carry those done steps, so My queue and the board's Needs you draw without reading any card.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, addNote } from "../src/cards.js";
import { askPerson, listAsks } from "../src/asks.js";
import { BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const fresh = () => { const { d, env } = world(); seedAgents(d, ["Main"]); return { d, db: tenantDb(env.DB, "northwind"), other: tenantDb(env.DB, "acme") }; };
const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
const action = { kind: "action", text: "Record the 30 second thank-you video for the form pages", then: "The web engineer adds it to the three thank-you pages.", how: "Record on your phone, landscape.\nUpload it to this card." };
const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.search(new RegExp("(async )?function " + name + "\\("))); return s.slice(0, s.indexOf("\n}\n") + 2); };

test("an open action ask carries the steps the person marked done since it was asked, with their results", async () => {
  const { d, db, other } = fresh();
  const c = await createCard(db, person, { title: "Video" });
  // A Done line from before the ask is an earlier ask's and does not count.
  await addNote(db, person, c.id, "Done: step 1 of 2: Record on your phone, landscape.", { at: "2000-01-01 00:00:00" });
  const { asks: [a] } = await askPerson(db, bot, c.id, [action]);
  d.prepare("UPDATE asks SET asked_at = '2001-01-01 00:00:00' WHERE id = ?").run(a.id);
  assert.deepEqual((await listAsks(db))[0].done_steps, []);
  await addNote(db, person, c.id, "Done: step 1 of 2: Record on your phone, landscape.");
  await addNote(db, person, c.id, "Done: step 2 of 2: Upload it to this card.\nResult: uploaded as video.mp4");
  // An assistant writing the same words does not mark a step done.
  await addNote(db, bot, c.id, "Done: step 2 of 2: Something else");
  const [x] = await listAsks(db);
  assert.deepEqual(x.done_steps, [["Record on your phone, landscape.", ""], ["Upload it to this card.", "uploaded as video.mp4"]]);
  // Another tenant's asks and lines are not seen.
  assert.equal((await listAsks(other)).length, 0);
});

test("My queue and Needs you draw an action ask from its done steps, without reading the card", () => {
  const q = fn("drawQueue");
  assert.doesNotMatch(q, /api\("\/api\/cards\/"/, "no card is read per ask");
  assert.match(BOARD_JS, /function stepCard\(x\) \{/);
  assert.match(fn("stepCard"), /doneMap: new Map\(x\.done_steps \|\| \[\]\)/);
  const h = fn("askHere");
  assert.doesNotMatch(h, /api\("\/api\/cards\/"/);
  assert.match(h, /x\.full = stepCard\(x\);/);
});

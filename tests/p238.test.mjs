// P238 (Sam, 16 Dec 2026, card c692cc17): "I updated one site with notes, and I left a whole bunch in a chain of
// them. I need to make sure that the approval goes to only the one site that I'm working on. Plus, when I submit
// feedback on the CRM, I want to do it only in the CRM and have the Brain card updated. For the approval, can I have
// approval buttons at the end of it?"
// The card held 52 site reviews whose last step read the same, and a step's Done line named only the step's words, so
// a result typed on one review showed on all of them and went out with whichever was answered next.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, getCard } from "../src/cards.js";
import { askPerson, listAsks, answerAsk, resolveSite, doneFor } from "../src/asks.js";
import { respond } from "../src/index.js";
import { BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const person = { name: "sam@example.com", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant", agent: "SpecSite" };
const review = (site) => ({ kind: "action", text: `Review the new ${site} spec site at https://crm.northwindit.com/sites, then press Approve or Send back.`,
  how: `1. Open https://crm.northwindit.com/sites and open ${site}.\n2. Press Approve, or Send back with what to change.`, then: "SpecSite starts its outreach or rebuilds it." });
const doneLine = (num, of, step, result, askId) => "Done: step " + num + " of " + of + (askId ? " (ask " + askId.slice(0, 8) + ")" : "") + ": " + step + (result ? "\nResult: " + result : "");

async function seeded() {
  const { d, env } = world(); seedAgents(d, ["SpecSite"]);
  const db = tenantDb(env.DB, "northwind");
  const c = await createCard(db, bot, { title: "Spec site run", owner: "SpecSite" }, { rules: false });
  const { asks } = await askPerson(db, bot, c.id, [review("hollisengineering.com"), review("lawreed.com"), review("reed.com")]);
  const log = (text, at) => d.prepare("INSERT INTO card_log (tenant_id, card_id, actor, actor_kind, kind, text, at) VALUES ('northwind', ?, 'sam@example.com', 'person', 'note', ?, ?)").run(c.id, text, at);
  return { d, env, db, c, asks, log };
}

test("listAsks gives each review its own done steps", async () => {
  const { db, asks: [a, b, c], log } = await seeded();
  log(doneLine(2, 2, "Press Approve, or Send back with what to change.", "This is the old-style package.", a.id), "2099-01-01 00:00:00");
  const by = new Map((await listAsks(db)).map((x) => [x.id, x]));
  assert.deepEqual(by.get(a.id).done_steps, [["Press Approve, or Send back with what to change.", "This is the old-style package."]]);
  assert.deepEqual(by.get(b.id).done_steps, [], "the other site's review does not show it");
  assert.deepEqual(by.get(c.id).done_steps, []);
  // A line from before P238 names no ask: with several reviews open it could be any of them, so it counts for none.
  log(doneLine(1, 2, "Open https://crm.northwindit.com/sites and open lawreed.com."), "2099-01-01 00:00:01");
  assert.deepEqual(new Map((await listAsks(db)).map((x) => [x.id, x])).get(b.id).done_steps, []);
});

test("an untagged line still counts when its card has a single open action ask", () => {
  assert.equal(doneFor("Done: step 1 of 2: Open it", "abcdef12aaaa", 1), true);
  assert.equal(doneFor("Done: step 1 of 2: Open it", "abcdef12aaaa", 2), false);
  assert.equal(doneFor("Done: step 1 of 2 (ask abcdef12): Open it", "abcdef12aaaa", 5), true);
  assert.equal(doneFor("Done: step 1 of 2 (ask abcdef12): Open it", "99999999aaaa", 1), false);
  assert.equal(doneFor("Done: step 1 of 2 (ask abcdef12): Open it", null, 0), false, "the card's own steps read only lines naming no ask");
});

test("the card page reads done steps per ask, and the step buttons write the ask's id", () => {
  const src = BOARD_JS.slice(BOARD_JS.indexOf('const DONE_STEP = "Done: step "'), BOARD_JS.indexOf("function stepRow("));
  const { doneSteps, doneLine: line } = new Function("const STEP_HEAD = /^[A-Z]{2,}\\b(?![a-z])/;" + src + "; return { doneSteps, doneLine };")();
  const step = "Press Approve, or Send back with what to change.";
  assert.equal(line(2, 2, step, "too plain", "1a2b3c4d5e6f"), "Done: step 2 of 2 (ask 1a2b3c4d): " + step + "\nResult: too plain");
  const card = { asks: [{ id: "1a2b3c4d5e6f", state: "open", kind: "action" }, { id: "99998888aaaa", state: "open", kind: "action" }],
    log: [{ actor_kind: "person", at: "2026-12-16 08:17:15", text: line(2, 2, step, "too plain", "1a2b3c4d5e6f") }] };
  assert.equal(doneSteps(card, "2026-12-16 00:00:00", "1a2b3c4d5e6f").get(step), "too plain");
  assert.equal(doneSteps(card, "2026-12-16 00:00:00", "99998888aaaa").has(step), false);
  assert.match(BOARD_JS, /stepRow\(mine, it, i \+ 1, steps\.length, done, x\.full \? after : undefined, x\.id\)/);
  assert.match(BOARD_JS, /\(mine\.doneMaps\[x\.id\] = doneSteps\(mine, x\.asked_at, x\.id\)\)/);
  assert.doesNotMatch(BOARD_JS, /mine\.doneMap = doneSteps/, "no one map shared by every ask on a card");
});

test("a review ends with an Approve button, and the answer reads Approved for that review alone", async () => {
  assert.match(BOARD_JS, /const REVIEW = /);
  assert.match(BOARD_JS, /text: "Approve", title: "Approve this one\. Only this review is answered\."/);
  assert.match(BOARD_JS, /answer\(results\(\) \? \{ approve: true, results: results\(\) \} : \{ approve: true \}, yes\)/);
  const REVIEW = new Function("return " + BOARD_JS.match(/const REVIEW = (\/.*\/i);/)[1])();
  assert.ok(REVIEW.test(review("x.com").text));
  assert.ok(REVIEW.test("Review the Peter Q. Alder & Co. spec site on the production Sites screen, then approve it or send it back with a note."));
  assert.ok(!REVIEW.test("Run the migration and press Done."));
  const { db, asks: [a, b] } = await seeded();
  const r = await answerAsk(db, person, a.id, { approve: true });
  assert.equal(r.ask ? r.ask.answer : (await db.first("SELECT answer FROM asks WHERE tenant_id = ?1 AND id = ?2", a.id)).answer, "Approved");
  assert.equal((await db.first("SELECT state FROM asks WHERE tenant_id = ?1 AND id = ?2", b.id)).state, "open", "the other review is untouched");
  await assert.rejects(answerAsk(db, person, b.id, {}), /done: true/);
});

test("approving a site in the CRM closes that site's review in the Brain, and only that one", async () => {
  const { d, db, c, asks: [mc, lawreed, mann] } = await seeded();
  const r = await resolveSite(db, bot, { site: "https://www.lawreed.com/", outcome: "approved", by: "sam@northwindit.com" });
  assert.deepEqual(r.closed, [lawreed.id]);
  const state = (id) => d.prepare("SELECT state FROM asks WHERE id = ?").get(id).state;
  assert.equal(state(lawreed.id), "withdrawn");
  assert.equal(state(mann.id), "open", "reed.com is a different site from lawreed.com");
  assert.equal(state(mc.id), "open");
  const card = await getCard(db, c.id);
  assert.ok(card.log.some((l) => l.to === "SpecSite" && /Answer: Approved in the CRM by sam@northwindit\.com\./.test(l.text) && l.text.includes("lawreed.com")), "the asker is told");
  // Sent back needs what to change, and goes to the asker the same way.
  await assert.rejects(resolveSite(db, bot, { site: "reed.com", outcome: "sent_back" }), /what to change/);
  await resolveSite(db, bot, { site: "reed.com", outcome: "sent_back", note: "The hero needs a photo." });
  assert.equal(state(mann.id), "withdrawn");
  assert.ok((await getCard(db, c.id)).log.some((l) => /Sent back in the CRM by the person\. The hero needs a photo\./.test(l.text)));
  // The last review closed puts the card back with its owner.
  await resolveSite(db, bot, { site: "hollisengineering.com", outcome: "approved" });
  const after = await getCard(db, c.id);
  assert.equal(after.lane, "progress"); assert.equal(after.owner, "SpecSite");
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'ask' AND state = 'done' AND changes_json LIKE '%withdrawn%'").get().n, 3, "each close is recorded in events");
  assert.deepEqual((await resolveSite(db, bot, { site: "nosuchsite.com", outcome: "approved" })).closed, []);
});

test("P239: only the site's review closes; a call or email ask naming the same domain stays open and is listed", async () => {
  const { d, db, c, asks: [, lawreed] } = await seeded();
  const { asks: [call, email] } = await askPerson(db, bot, c.id, [
    { kind: "action", text: "Call Martin at the office about the lawreed.com website", how: "1. Call 555 0100.\n2. Press Done.", then: "SpecSite logs the call." },
    { kind: "approval", text: "Approve the first email to lawreed.com", how: "The day 0 email goes to Alan Reed.", then: "It is sent." }]);
  const r = await resolveSite(db, bot, { site: "lawreed.com", outcome: "approved" });
  assert.deepEqual(r.closed, [lawreed.id]);
  assert.deepEqual(r.left_open.sort(), [call.id, email.id].sort());
  const state = (id) => d.prepare("SELECT state FROM asks WHERE id = ?").get(id).state;
  assert.equal(state(call.id), "open"); assert.equal(state(email.id), "open");
});

test("only an assistant or the CRM's token reports a site; a bad domain or outcome is refused", async () => {
  const { db } = await seeded();
  await assert.rejects(resolveSite(db, person, { site: "lawreed.com", outcome: "approved" }), /only the CRM/);
  await assert.rejects(resolveSite(db, bot, { site: "lawreed", outcome: "approved" }), /domain/);
  await assert.rejects(resolveSite(db, bot, { site: "lawreed.com", outcome: "maybe" }), /approved or sent_back/);
});

test("POST /api/asks/site answers an assistant", async () => {
  const { env } = await seeded();
  const r = await respond(new Request("https://brain.test/api/asks/site", { method: "POST", headers: { "x-brain-tenant": "northwind", "x-brain-actor": "crm", "x-brain-role": "assistant", "content-type": "application/json" }, body: JSON.stringify({ site: "lawreed.com", outcome: "approved" }) }), env);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).closed.length, 1);
});

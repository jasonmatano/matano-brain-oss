// P12: asks. An ask stands on its own or is refused, only a person answers,
// and the answer goes back to the card's owner without anybody chasing it.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { createCard, getCard, updateCard, addNote, inbox } from "../src/cards.js";
import { cleanAsk, askPerson, answerAsk, withdrawAsk, listAsks, getCardWithAsks } from "../src/asks.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const fresh = () => { const { d, env } = world(); seedAgents(d, ["Main", "Builder"]); return { d, env, db: tenantDb(env.DB, "northwind"), other: tenantDb(env.DB, "acme") }; };
const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
const decision = { kind: "decision", text: "May a proposal include prices that are not published on the website yet?", then: "The CRM engineer builds the price search with or without them.",
  options: [{ label: "Yes, allow them", means: "A proposal can offer the Blacklist Assessment at $395 before it is public." }, { label: "No, published only", means: "Unpublished items stay out of the search until you publish them." }],
  because: "A proposal goes to one client, so it is not a public price list." };
const action = { kind: "action", text: "Record the 30 second thank-you video for the form pages", then: "The web engineer adds it to the three thank-you pages.", how: "Record on your phone, landscape.\nUpload it to this card." };
const approval = { kind: "approval", text: "Approve CRM release 1710 to production", then: "The CRM engineer merges it and the Northwind Digital funnel goes live.", how: "Four finished features ship together: call notes, inbox v1.2, reopen for changes, and open alerts. No price changes." };

test("an ask that points somewhere else is refused, and so is one missing what makes it answerable", () => {
  const no = (patch, re) => assert.throws(() => cleanAsk({ ...decision, ...patch }), is(400, re), JSON.stringify(patch));
  no({ text: "Sam: answer Q1 to Q3 in the card log" }, /question number/);
  no({ text: "Please answer the three questions, see the log for them" }, /the log or a plan/);
  no({ text: "Approve the approach described in the plan please" }, /the log or a plan/);
  no({ text: "Confirm the option we discussed, as discussed before" }, /said earlier/);
  no({ then: "Covered in Q2 and what follows it" }, /question number/);
  no({ options: [{ label: "Yes", means: "Same as the option above, but more of it" }, decision.options[1]] }, /said earlier/);
  no({ text: "Yes or no?" }, /too short/);
  no({ then: undefined }, /then .* is needed/);
  no({ options: [decision.options[0]] }, /2 to 5 options/);
  no({ options: [{ label: "Yes" }, { label: "No" }] }, /means .* is needed/);
  no({ because: undefined }, /because .* is needed/);
  no({ options: [decision.options[0], { ...decision.options[1], label: "yes, allow them" }] }, /same label/);
  assert.throws(() => cleanAsk({ ...action, how: undefined }), is(400, /how .* is needed/));
  assert.throws(() => cleanAsk({ ...action, how: Array.from({ length: 9 }, (_, i) => `Step ${i + 1} of the long job`).join("\n") }), is(400, /more than 8 steps/));
  assert.throws(() => cleanAsk({ ...approval, how: "It is fine" }), is(400, /too short/));
  assert.throws(() => cleanAsk({ ...action, options: decision.options }), is(400, /only a decision/));
  assert.throws(() => cleanAsk({ ...decision, urgent: true }), is(400, /not an ask field/));
  for (const a of [decision, action, approval]) assert.equal(cleanAsk(a).text, a.text);
});

test("asking moves the card to Needs you and writes the asks themselves as its next step; one bad ask refuses them all", async () => {
  const { db } = fresh();
  const c = await createCard(db, person, { title: "Price guide", lane: "progress", owner: "CRM engineer", action: "Plan it" });
  await assert.rejects(askPerson(db, bot, c.id, [decision, { ...action, text: "Do the thing in Q2 of the plan" }]), is(400, /ask 2: .*question number/));
  assert.deepEqual(await listAsks(db), [], "a refused batch left an ask behind");
  assert.equal((await getCard(db, c.id)).lane, "progress");
  await assert.rejects(askPerson(db, bot, "nope", [decision]), is(404));
  const r = await askPerson(db, bot, c.id, [decision, action]);
  assert.equal(r.asks.length, 2);
  const now = await getCardWithAsks(db, c.id);
  assert.equal(now.lane, "needs");
  assert.equal(now.action, `${decision.text}\n${action.text}`);
  assert.deepEqual(now.asks.map((a) => [a.kind, a.state, a.asked_by]), [["decision", "open", "sam via Claude"], ["action", "open", "sam via Claude"]]);
  assert.deepEqual((await listAsks(db)).map((a) => [a.text, a.card.title, a.card.owner]), [[decision.text, "Price guide", "CRM engineer"], [action.text, "Price guide", "CRM engineer"]]);
});

test("only a person answers; each answer reaches the assistants' inbox; the last one sends the card back to its owner", async () => {
  const { d, db, other } = fresh();
  const c = await createCard(db, person, { title: "Price guide", lane: "progress", owner: "CRM engineer", action: "Plan it" });
  const { asks: [q1, q2] } = await askPerson(db, bot, c.id, [decision, approval]);
  await assert.rejects(answerAsk(db, bot, q1.id, { choice: 0 }), is(403, /only a person/));
  await assert.rejects(answerAsk(other, person, q1.id, { choice: 0 }), is(404), "another tenant answered it");
  assert.deepEqual(await listAsks(other), []);
  await assert.rejects(answerAsk(db, person, q1.id, { choice: 5 }), is(400));
  await assert.rejects(answerAsk(db, person, q1.id, { approve: true }), is(400, /choice/));
  await assert.rejects(answerAsk(db, person, q2.id, { choice: 0 }), is(400, /approve/));
  const first = await answerAsk(db, person, q1.id, { choice: 1, note: "Until I publish them." });
  assert.deepEqual([first.ask.answer, first.ask.state, first.open_on_card, first.card.lane], ["No, published only", "answered", 1, "needs"]);
  assert.equal(first.card.action, approval.text, "the card still listed an answered ask as its next step");
  assert.deepEqual((await inbox(db)).map((i) => i.text), [`${decision.text}\nAnswer: No, published only. Until I publish them.`]);
  await assert.rejects(answerAsk(db, person, q1.id, { choice: 0 }), is(409, /already answered/));
  const last = await answerAsk(db, person, q2.id, { approve: true });
  assert.deepEqual([last.open_on_card, last.card.lane, last.card.owner], [0, "progress", "CRM engineer"]);
  assert.match(last.card.action, /^Every answer is in\. Continue\.\n/);
  assert.ok(last.card.action.includes("Answer: No, published only. Until I publish them.") && last.card.action.includes("Answer: Approved."));
  assert.equal((await inbox(db)).length, 2);
  assert.deepEqual(await listAsks(db), []);
  assert.ok(d.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'ask' AND state = 'done'").get().n >= 3);
});

test("with nobody holding the card it goes to Ready; an action is answered with done; a withdrawn ask leaves the queue", async () => {
  const { db } = fresh();
  const c = await createCard(db, person, { title: "Video" });
  const { asks: [a, b] } = await askPerson(db, bot, c.id, [action, { ...action, text: "Upload the logo file to this card as a PNG" }]);
  await assert.rejects(answerAsk(db, person, a.id, {}), is(400, /done: true/));
  await withdrawAsk(db, bot, b.id, { reason: "Answered on the call this morning.", next: "Carry on with the build." });
  await assert.rejects(withdrawAsk(db, bot, b.id, { reason: "Answered on the call this morning.", next: "Carry on with the build." }), is(409));
  assert.equal((await listAsks(db)).length, 1);
  const r = await answerAsk(db, person, a.id, { done: true });
  assert.deepEqual([r.ask.answer, r.card.lane], ["Done", "queued"]);
});

test("over HTTP: an assistant's token asks and reads, a person answers, and a card carries its asks", async () => {
  const { env } = fresh();
  const call = (path, { method = "GET", body, role = "owner" } = {}) => respond(new Request(`https://brain.test${path}`, {
    method, headers: { "content-type": "application/json", "x-brain-tenant": "northwind", "x-brain-actor": "sam", "x-brain-role": role },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env);
  const { card } = await (await call("/api/cards", { method: "POST", body: { title: "T", owner: "Codex" } })).json();
  const bad = await call(`/api/cards/${card.id}/asks`, { method: "POST", role: "assistant", body: { asks: [{ ...decision, text: "Answer Q1 to Q3 (card log)" }] } });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /stands on its own/);
  const made = await (await call(`/api/cards/${card.id}/asks`, { method: "POST", role: "assistant", body: { asks: [decision] } })).json();
  const id = made.asks[0].id;
  assert.equal((await call(`/api/asks/${id}/answer`, { method: "POST", role: "assistant", body: { choice: 0 } })).status, 403);
  assert.equal((await (await call("/api/asks")).json()).asks.length, 1);
  assert.equal((await (await call(`/api/cards/${card.id}`)).json()).card.asks[0].options[0].label, "Yes, allow them");
  const done = await (await call(`/api/asks/${id}/answer`, { method: "POST", role: "member", body: { choice: 0 } })).json();
  assert.deepEqual([done.ask.answer, done.card.lane], ["Yes, allow them", "progress"]);
});

test("a corrected ask takes the place of the one it corrects, and withdrawing the last ask hands the card back", async () => {
  const { db } = fresh();
  const c = await createCard(db, bot, { title: "Staging secrets", lane: "progress", owner: "Main", action: "Set it up" });
  const { asks: [wrong] } = await askPerson(db, bot, c.id, [action]);
  const fixed = { ...action, text: "Set the secrets by worker name from any folder" };
  await assert.rejects(askPerson(db, bot, c.id, [fixed], { replaces: ["nope"] }), is(400, /not an open ask on this card/));
  // Without replaces both stay open, and the assistant is told so.
  const twice = await askPerson(db, bot, c.id, [{ ...action, text: "Check the folder exists before anything else" }]);
  assert.deepEqual(twice.still_open.map((a) => a.id), [wrong.id]);
  const r = await askPerson(db, bot, c.id, [fixed], { replaces: [wrong.id, twice.asks[0].id] });
  assert.equal(r.still_open, undefined);
  let card = await getCardWithAsks(db, c.id);
  assert.deepEqual(card.asks.filter((a) => a.state === "open").map((a) => a.text), [fixed.text]);
  assert.equal(card.action, fixed.text);
  // The corrected one keeps its id; the other it replaces is withdrawn.
  assert.deepEqual([r.asks[0].id, r.corrected.was], [wrong.id, action.text]);
  assert.equal(card.asks.find((a) => a.id === twice.asks[0].id).state, "withdrawn");
  // An assistant gives the reason and its next step; the reason goes on the card and the step becomes the card's.
  await assert.rejects(withdrawAsk(db, bot, r.asks[0].id), is(400, /reason/));
  await assert.rejects(withdrawAsk(db, bot, r.asks[0].id, { reason: "Not needed any more, it turns out." }), is(400, /next/));
  const w = await withdrawAsk(db, bot, r.asks[0].id, { reason: "The folder already exists on the server.", next: "Copy the files into the folder and run the import." });
  assert.equal(w.open_on_card, 0);
  card = await getCardWithAsks(db, c.id);
  assert.deepEqual([card.lane, card.action], ["progress", "Copy the files into the folder and run the import."]);
  assert.match(card.log.at(-1).text, /^Withdrew the ask "Set the secrets by worker name from any folder": The folder already exists on the server\.$/);
});

test("an assistant cannot put a card in Needs you without an ask on it; a person can, and ask_person does", async () => {
  const { db } = fresh();
  const c = await createCard(db, bot, { title: "Admin behind Google login", lane: "progress", owner: "Builder", action: "Build it" });
  // Moving it there with the steps in a note is what left a person with nothing to act on.
  await assert.rejects(updateCard(db, bot, c.id, c.version, { lane: "needs", action: "Sent the steps in the log" }), is(400, /goes to Needs you through ask_person/));
  await assert.rejects(createCard(db, bot, { title: "Needs you from the start", lane: "needs" }), is(400, /ask_person/));
  // ask_person moves it, because the ask is on the card first.
  await askPerson(db, bot, c.id, [action]);
  let card = await getCardWithAsks(db, c.id);
  assert.equal(card.lane, "needs");
  // Already there: an assistant may still change other fields, but not move it out while the ask is open (P91).
  await updateCard(db, bot, c.id, card.version, { priority: "high" });
  card = await getCardWithAsks(db, c.id);
  await assert.rejects(updateCard(db, bot, c.id, card.version, { lane: "progress" }), is(400, /still open/));
  // A person puts any card on their own list.
  const d = await createCard(db, person, { title: "Mine to do", lane: "needs" });
  assert.equal(d.lane, "needs");
});

test("parts of a step do not count as steps: eight steps is the limit, with their parts under them", () => {
  const steps = (n, parts) => Array.from({ length: n }, (_, i) => `Do thing number ${i + 1} on the settings page` + (parts ? "\na. First part of it\nb. Second part of it" : "")).join("\n");
  const ask = (how) => cleanAsk({ kind: "action", text: "Set up the admin sign-in for the site", then: "The owner builds the admin page.", how });
  assert.equal(ask(steps(8, true)).how.split("\n").length, 24);
  assert.throws(() => ask(steps(9, false)), is(400, /more than 8 steps/));
  assert.throws(() => ask(steps(8, true) + "\n" + Array.from({ length: 7 }, (_, i) => `${"cdefghi"[i]}. One more part`).join("\n")), is(400, /more than 30 lines/));
});

test("asking again after the person wrote back changes the earlier ask of the same kind in place; a person can drop an ask", async () => {
  const { d, db } = fresh();
  const c = await createCard(db, bot, { title: "Merge the stack", lane: "progress", owner: "Builder", action: "Prepare the merges" });
  const { asks: [first] } = await askPerson(db, bot, c.id, [action]);
  const { asks: [decide] } = await askPerson(db, bot, c.id, [decision]);
  // Asked together, before the person said anything: both stay.
  assert.equal((await getCardWithAsks(db, c.id)).asks.filter((a) => a.state === "open").length, 2);
  d.prepare("UPDATE asks SET asked_at = datetime('now', '-5 minutes')").run();
  await addNote(db, person, c.id, "It failed with a Projects classic error", { kind: "instruction" });
  const again = await askPerson(db, bot, c.id, [{ ...action, text: "Run the merges again with the fixed commands" }]);
  assert.deepEqual([again.superseded, again.corrected.id], [undefined, first.id], "the failed action is corrected, the open decision is not");
  const card = await getCardWithAsks(db, c.id);
  assert.deepEqual(card.asks.filter((a) => a.state === "open").map((a) => a.text).sort(), [decision.text, "Run the merges again with the fixed commands"].sort());
  assert.equal(card.asks.length, 2, "one ask per thing: nothing withdrawn, nothing doubled");
  // The person takes the decision off their own list.
  await withdrawAsk(db, person, decide.id);
  assert.equal((await getCardWithAsks(db, c.id)).asks.find((a) => a.id === decide.id).state, "withdrawn");
});

test("a choice put as an action or an approval is refused, so the person always gets options and a recommendation", () => {
  // The ask that reached Sam on 13 Nov: four choices, no options, no recommendation.
  const codex = { kind: "action", text: "Review the Northwind Digital restaurant pilot and specify the starting price, number of pilot spots, and included services.", then: "Codex turns the agreed offer into a draft funnel brief.",
    how: "Choose the starting price and pilot size.\nConfirm whether the base offer includes the mobile site and menu only, or also ordering.\nConfirm whether portfolio permission is optional." };
  assert.throws(() => cleanAsk(codex), is(400, /asks the person to choose\. A choice is kind decision/));
  assert.throws(() => cleanAsk({ ...action, text: "Pick the photo for the home page hero" }), is(400, /kind decision/));
  assert.throws(() => cleanAsk({ ...action, how: "1. Open the CRM\n2. Decide which firms get the email" }), is(400, /kind decision/));
  assert.throws(() => cleanAsk({ ...approval, how: "Approve the pilot and tell us how many restaurants it takes" }), is(400, /kind decision/));
  // Real actions, and a value only the person knows, still go through.
  for (const ok of [
    { ...action, text: "Reply with the starting price for the restaurant pilot" },
    { ...action, text: "Set the secret FUNNELS_INTAKE_KEY on the staging CRM Worker", how: "Open the Cloudflare dashboard\nAdd the secret with the value from 1Password" },
    { ...action, text: "Open the staging link and submit the form once", how: "Check whether the alert email arrives within a minute" },
    // Steps from real asks: clicks and questions for somebody else, not choices for the person.
    { ...action, text: "Give the GitHub deploy token access to D1 (about 1 minute)", how: "1. Open the API tokens page and choose the three dots, then Edit.\n2. Choose Continue to summary, then Update token." },
    { ...action, text: "Try the updated design studio on your throwaway staging order", how: "Pick the piece you like best and use What should change to get it right.\nPick any goals and timeline." },
    { ...action, text: "Stop in at Harbor's and find out which POS they run", how: "Ask: about how many orders a week come through Slice?\nReply here with what they said." },
    { ...action, text: "Send one short email from reports@ and say whether the DKIM switch shows Enabled", how: "Answer this ask with sent and whether the switch was already Enabled" },
  ]) assert.equal(cleanAsk(ok).kind, "action", ok.text);
});

test("an ask the person sent back leaves their list until the card comes back to them, and a newer ask shows", async () => {
  const { db } = fresh();
  const c = await createCard(db, bot, { title: "Check the site", owner: "Builder", lane: "progress", action: "Build" });
  const first = (await askPerson(db, bot, c.id, [action])).asks[0];
  assert.deepEqual((await listAsks(db)).map((a) => a.id), [first.id]);
  // The queue's Send back: a person's line starting "Sent back:", and the card moves to its owner.
  await addNote(db, person, c.id, 'Sent back: About "' + action.text + '": the phone in step 1 is not mine.', { kind: "instruction", to: "Builder" });
  const now = await getCard(db, c.id);
  await updateCard(db, person, c.id, now.version, { lane: "progress", owner: "Builder", action: "The person sent back the ask" });
  assert.deepEqual(await listAsks(db), [], "a sent-back ask stayed on the person's list");
  // The owner answers and gives it back: it shows again.
  const back = await getCard(db, c.id);
  await updateCard(db, bot, c.id, back.version, { lane: "needs" });
  assert.deepEqual((await listAsks(db)).map((a) => a.id), [first.id], "the ask did not come back with the card");
});

test("sending back one ask hides only that ask: the card's other asks stay in the person's queue", async () => {
  // 25 Nov: Sam sent back the Thanksgiving carousel approval, and the Story and thank-you approvals on the same card
  // vanished from his queue with it. Thanksgiving passed before anyone noticed.
  const { db } = fresh();
  const c = await createCard(db, bot, { title: "Holiday posts", owner: "Builder", lane: "progress", action: "Post" });
  const other = { ...action, text: "Send the thank-you post from the shared inbox today" };
  const third = { ...action, text: "Open the poll draft and confirm the four answers", how: "Open the draft in Buffer.\nCheck the four answers read right." };
  const [a, b, q] = (await askPerson(db, bot, c.id, [action, other, third])).asks;
  await addNote(db, person, c.id, "Sent back: About '" + action.text + "': No push it now.", { kind: "instruction", to: "Builder" });
  await addNote(db, person, c.id, "Question on step 2 of 2: Check the four answers read right.\nWhich four?", { kind: "instruction", to: "Builder" });
  const now = await getCard(db, c.id);
  await updateCard(db, person, c.id, now.version, { lane: "progress", owner: "Builder", action: "The person sent back one ask" });
  assert.deepEqual((await listAsks(db)).map((x) => x.id), [b.id], "only the sent-back and questioned asks leave the queue");
  assert.ok(a && q);
});

test("a sent-back ask nobody has answered comes back to the person's queue after 12 hours, marked as stalled", async () => {
  // Sam, 28 Nov: a sent-back ask that the owner never follows up on comes back to him "after 12 hours".
  const { d, db } = fresh();
  const c = await createCard(db, bot, { title: "Holiday posts", owner: "Builder", lane: "progress", action: "Post" });
  const [a] = (await askPerson(db, bot, c.id, [action])).asks;
  await addNote(db, person, c.id, "Sent back: About '" + action.text + "': No push it now.", { kind: "instruction", to: "Builder" });
  const now = await getCard(db, c.id);
  await updateCard(db, person, c.id, now.version, { lane: "progress", owner: "Builder", action: "The person sent back the ask" });
  d.prepare("UPDATE asks SET asked_at = datetime('now', '-14 hours') WHERE id = ?").run(a.id);
  d.prepare("UPDATE card_log SET at = datetime('now', '-11 hours') WHERE card_id = ? AND text LIKE 'Sent back:%'").run(c.id);
  assert.deepEqual(await listAsks(db), [], "back before 12 hours");
  d.prepare("UPDATE card_log SET at = datetime('now', '-13 hours') WHERE card_id = ? AND text LIKE 'Sent back:%'").run(c.id);
  const [back] = await listAsks(db);
  assert.equal(back.id, a.id);
  assert.ok(back.sent_back_at, "the queue says when it was sent back");
  const { BOARD_JS } = await import("../src/board.js");
  assert.match(BOARD_JS, /x\.sent_back_at/);
  new Function(BOARD_JS);
});

test("an ask on a card parked until a later day leaves the person's queue until that day, then comes back", async () => {
  // On 14 Nov Sam said "pend this until Monday" on three cards; they were parked, but their asks stayed in his queue.
  const { d, db } = fresh();
  const c = await createCard(db, bot, { title: "Harbor's first contact", lane: "progress", owner: "Builder", action: "Ask" });
  await askPerson(db, bot, c.id, [action]);
  assert.equal((await listAsks(db)).length, 1);
  d.prepare("UPDATE cards SET lane = 'parked', review_on = date('now', '+2 days') WHERE id = ?").run(c.id);
  assert.equal((await listAsks(db)).length, 0, "a parked card's ask still shows before its day");
  d.prepare("UPDATE cards SET review_on = date('now') WHERE id = ?").run(c.id);
  assert.equal((await listAsks(db)).length, 1, "on its day it comes back");
  d.prepare("UPDATE cards SET review_on = NULL WHERE id = ?").run(c.id);
  assert.equal((await listAsks(db)).length, 1, "parked with no day stays visible, so nothing is lost");
});

test("a message between triple-backtick lines counts as one line toward an ask's step and line limits", () => {
  const fence = "```";
  const body = Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of the message to paste.`);
  const how = ["Open the profile as the page.", "Tap Message and paste this, once:", fence, ...body, fence, "Press Done and say which account sent it."].join("\n");
  const ask = cleanAsk({ kind: "action", text: "Send the approved Facebook message to Nadia's Pizza once", then: "The follow-up is logged as sent.", how });
  assert.equal(ask.how, how, "the block is kept as written");
  // Without a fence the same lines are 33 steps and refused.
  assert.throws(() => cleanAsk({ kind: "action", text: "Send the approved Facebook message to Nadia's Pizza once", then: "The follow-up is logged as sent.", how: how.split(fence).join("") }), (e) => e.status === 400);
});

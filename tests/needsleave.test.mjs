// P91: a card leaves Needs only when nothing on it waits for the person. On 27 Nov a session moved the 3CX card back
// to Working after Sam answered in chat, leaving the ask open: his queue showed a question already settled.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, getCard, updateCard } from "../src/cards.js";
import { askPerson, withdrawAsk } from "../src/asks.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const bot = { name: "sam via Claude", kind: "assistant" }, person = { name: "sam", kind: "person" };
const ask = { kind: "decision", text: "Which certificate should the new phone server use?", then: "The setup finishes with it.",
  options: [{ label: "Free Let's Encrypt", means: "A free certificate renewed every 90 days" }, { label: "Pause setup", means: "Block the setup page and wait until tomorrow" }],
  because: "It is free and renews by itself every ninety days." };

test("a session cannot move a card out of Needs while an ask is open; withdrawing it first, or Done, or a person, can", async () => {
  const { d, env } = world(); seedAgents(d, ["Builder"]);
  const db = tenantDb(env.DB, "northwind");
  const c = await createCard(db, bot, { title: "New PBX", owner: "Builder", lane: "progress", action: "Set up" });
  const { asks } = await askPerson(db, bot, c.id, [ask]);
  let now = await getCard(db, c.id);
  assert.equal(now.lane, "needs");
  await assert.rejects(() => updateCard(db, bot, c.id, now.version, { lane: "progress", action: "Finish setup" }),
    (e) => e.status === 400 && /still open/.test(e.message) && /withdraw_ask/.test(e.message));
  // Other fields can change while it waits.
  now = await updateCard(db, bot, c.id, now.version, { detail: "Cert step reached." });
  await withdrawAsk(db, bot, asks[0].id, { reason: "Sam answered in chat: Let's Encrypt.", next: "Finish setup" });
  now = await getCard(db, c.id);
  assert.notEqual(now.lane, "needs");
  // A person can always move a card; Done closes it (the sweep withdraws what is left).
  const c2 = await createCard(db, bot, { title: "Other", owner: "Builder", lane: "progress", action: "Do" });
  await askPerson(db, bot, c2.id, [ask]);
  now = await getCard(db, c2.id);
  now = await updateCard(db, person, c2.id, now.version, { lane: "queued" });
  assert.equal(now.lane, "queued");
});

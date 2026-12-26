// P194 (card 3d04a298, 7 Dec): the idle sweep reassigned card 8ff48209 from Business-Main at 14:30:38 "for 88 hours"
// while it wrote on the card every few minutes. Business-Main moved the card from Needs you to Working at 14:30:37,
// between the sweep's two reads: the read of when each owner last wrote covered only cards then in Working or Ready,
// so it left this card out, and the card list read a moment later had it in Working. With no time for it the sweep
// fell back to when the card was made, 88 hours before, and reassigned it at the version it read again just then.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, getCard, updateCard, addNote } from "../src/cards.js";
import { sweepIdle, idleCards, IDLE_HOURS } from "../src/idle.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const fresh = () => {
  const { d, env } = world();
  seedAgents(d, ["Builder", "Main"]);
  d.prepare("UPDATE agents SET roles_json = '[\"Coordinator\"]' WHERE name = 'Main'").run();
  return { d, db: tenantDb(env.DB, "northwind") };
};
const bot = (agent) => ({ name: "sam via Claude", kind: "assistant", agent });
const back = (d, id, minutes) => {
  const by = `-${minutes} minutes`;
  d.prepare("UPDATE events SET at = datetime(at, ?) WHERE card_id = ?").run(by, id);
  d.prepare("UPDATE card_log SET at = datetime(at, ?) WHERE card_id = ?").run(by, id);
  d.prepare("UPDATE cards SET created_at = datetime(created_at, ?), updated_at = datetime(updated_at, ?) WHERE id = ?").run(by, by, id);
};
// A handle that runs `between` once, right after the read of when owners last wrote: the card moves in that moment.
const racing = (db, between) => {
  let done = false;
  const all = async (sql, ...a) => {
    const r = await db.all(sql, ...a);
    if (!done && /AS wrote/.test(sql)) { done = true; await between(); }
    return r;
  };
  return { ...db, all };
};

test("a card that moves into Working while the sweep reads is not counted from the day it was made", async () => {
  const { d, db } = fresh();
  const c = await createCard(db, bot("Builder"), { title: "Phone setup", lane: "progress", owner: "Builder", action: "Apply the change" });
  // 88 hours old, nudged once 5 hours ago, then out of Working (in production it waited on the person), the owner writing all along.
  back(d, c.id, 88 * 60);
  await addNote(db, { name: "Brain", kind: "assistant" }, c.id, "Idle: you have written nothing here for 80 hours.");
  back(d, c.id, 5 * 60);
  await updateCard(db, bot("Builder"), c.id, (await getCard(db, c.id)).version, { lane: "backlog" });
  await addNote(db, bot("Builder"), c.id, "Applied, waiting on the test call.");
  back(d, c.id, 30);
  // The owner claims it back into Working between the two reads.
  const claim = async () => updateCard(db, bot("Builder"), c.id, (await getCard(db, c.id)).version, { lane: "progress" });
  assert.deepEqual(await sweepIdle(racing(db, claim)), [], "the owner's card was nudged or taken mid claim");
  const now = await getCard(db, c.id);
  assert.deepEqual([now.owner, now.lane], ["Builder", "progress"]);
  assert.equal((await idleCards(db)).has(c.id), false);
});

test("a card changed after the sweep read it is not reassigned over the change", async () => {
  const { d, db } = fresh();
  const c = await createCard(db, bot("Builder"), { title: "Quiet card", lane: "progress", owner: "Builder", action: "Ship it" });
  back(d, c.id, (IDLE_HOURS + 1) * 60);
  await addNote(db, { name: "Brain", kind: "assistant" }, c.id, "Idle: you have written nothing here for 3 hours.");
  back(d, c.id, (IDLE_HOURS + 1) * 60);
  // Truly quiet, so the sweep means to take it; the owner changes it just after the sweep read the cards.
  let hit = false;
  const all = async (sql, ...a) => {
    const r = await db.all(sql, ...a);
    if (!hit && /FROM cards/.test(sql) && /lane IN \('progress', 'staging', 'queued'\) AND owner IS NOT NULL/.test(sql) && !/AS wrote/.test(sql) && r.length && "version" in r[0]) {
      hit = true; await updateCard(db, bot("Builder"), c.id, r[0].version, { action: "Shipping now" });
    }
    return r;
  };
  const late = { ...db, all };
  assert.deepEqual((await sweepIdle(late)).filter((x) => x.did === "reassign"), []);
  assert.equal((await getCard(db, c.id)).owner, "Builder");
});

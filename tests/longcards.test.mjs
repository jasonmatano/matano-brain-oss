// The usage review of 25 Dec 2026, item 6: 21 cards had over 100 log lines and nothing at the top said where they stood.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { addNote, createCard, getCard, updateCard, LONG_LOG } from "../src/cards.js";
import { cardFull, shortLog, RECENT_LOG } from "../src/files.js";
import { checkIn } from "../src/work.js";
import { mcp } from "../src/mcp.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const bot = { name: "sam via Claude", kind: "assistant", agent: "Writer" }, person = { name: "sam@northwindit.com", kind: "person" };
async function seeded() {
  const { d, env } = world(); seedAgents(d, ["Writer", "Other"]);
  const db = tenantDb(env.DB, "northwind");
  const c = await createCard(db, bot, { title: "Long one", owner: "Writer", action: "Go on", lane: "progress" }, { rules: false });
  const write = async (n, who = bot) => { for (let i = 0; i < n; i++) { if (i && i % 20 === 0) pass(); await addNote(db, who, c.id, `line ${i}`); } };
  // Everything so far happened two minutes earlier, so "after the summary" never hangs on one second.
  const pass = () => { for (const t of ["card_log", "events"]) d.prepare(`UPDATE ${t} SET at = datetime(at, '-2 minutes')`).run(); };
  const sum = async (text) => { await updateCard(db, bot, c.id, (await getCard(db, c.id)).version, { summary: text }); pass(); };
  return { d, env, db, c, write, pass, sum, due: async (who = "Writer") => ((await checkIn(db, bot, who)).to_summarize || []).map((x) => x.updates_since) };
}

test("a long card asks its owner for a summary at check in, and again after 25 more updates", async () => {
  const w = await seeded();
  await w.write(LONG_LOG - 1); w.pass();
  assert.deepEqual(await w.due(), []); assert.equal((await getCard(w.db, w.c.id)).summary_state, undefined);
  await w.write(1); w.pass();
  assert.deepEqual(await w.due(), [LONG_LOG]); assert.deepEqual(await w.due("Other"), []);
  assert.match((await checkIn(w.db, bot, "Writer")).do_now, /to_summarize/);
  await w.sum("Built. Next: release.");
  assert.deepEqual(await w.due(), []);
  // Another field changing is not the summary being written.
  await w.write(LONG_LOG - 1); await updateCard(w.db, bot, w.c.id, (await getCard(w.db, w.c.id)).version, { action: "Still going" }); w.pass();
  assert.deepEqual(await w.due(), []);
  await w.write(1);
  assert.deepEqual(await w.due(), [LONG_LOG]);
  const st = (await getCard(w.db, w.c.id)).summary_state;
  assert.equal(st.due, true); assert.ok(st.written_at);
});

test("an assistant gets the newest lines and everything a person wrote, once the summary covers the rest", async () => {
  const w = await seeded();
  await w.write(2); await w.write(1, person); await w.write(40); w.pass();
  assert.equal(shortLog(await cardFull(w.db, w.c.id)).log.length, 43, "cut with nothing to cover the lines left out");
  await w.sum("Built. Next: release.");
  const full = await cardFull(w.db, w.c.id), short = shortLog(full);
  assert.equal(short.log.length, RECENT_LOG + 1);
  assert.equal(short.log[0].actor_kind, "person");
  assert.match(short.log_left_out, /^12 older lines .* whole_log true/);
  const call = async (args) => { const r = await mcp(w.db, { actor: "sam via Claude", role: "member", scope: "cards", kind: "assistant" }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_card", arguments: args } }, w.env); return JSON.parse((r.body || r).result.content[0].text); };
  assert.equal((await call({ id: w.c.id })).log.length, RECENT_LOG + 1);
  assert.equal((await call({ id: w.c.id, whole_log: true })).log.length, 43);
});

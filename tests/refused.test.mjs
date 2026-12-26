// An approved action that is refused comes back to the person (card dc0f3ebb, item 6).
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { mcp } from "../src/mcp.js";
import { createCard, getCard, inbox } from "../src/cards.js";
import { askPerson, answerAsk, listAsks } from "../src/asks.js";
import { reportRefused } from "../src/refused.js";
import { GUIDE } from "../src/guide.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const SHA = "6ba70ba7f233b52f177a0b8f0dfd649c9222ca34";
const REPO = "acme/site";
const fresh = () => { const { d, env } = world(); seedAgents(d, ["Builder", "Web"]); return { d, env, db: tenantDb(env.DB, "northwind") }; };
const person = { name: "sam", kind: "person" }, bot = (agent) => ({ name: "sam via Claude", kind: "assistant", agent });
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
const working = (db) => createCard(db, bot("Web"), { title: "Release the site", lane: "progress", owner: "Web", action: "Merge #49 to main" });
const release = { kind: "approval", text: "Approve releasing the new contact form to production", then: "The Brain merges it and the site's Deploy production runs.", how: "Merges staging into main: the new contact form and its spam check. No price or copy changes.", merge: { repo: REPO, pr: 49, sha: SHA } };
const github = (status) => async () => new Response(JSON.stringify({ message: "Resource not accessible by personal access token" }), { status });

test("a session reports a refused command: the person gets an action ask naming the window, the machine and the exact words", async () => {
  const { db } = fresh();
  const c = await working(db);
  const out = await reportRefused(db, bot("Web"), c.id, { command: "gh pr merge 49 --merge --repo acme/site", session: "Host-Web", machine: "Host", why: "denied by the auto mode classifier" });
  const [ask] = out.asks;
  assert.equal(ask.kind, "action");
  assert.equal(ask.text, "Let Host-Web run the command you approved on this card");
  assert.match(ask.how, /^Open the Host-Web window on Host\.\nType: run `gh pr merge 49 --merge --repo acme\/site` now, I approved it on the Brain\nIf it shows a prompt to allow the command, press Yes\.\nIt was stopped because: denied by the auto mode classifier$/);
  const card = await getCard(db, c.id);
  assert.equal(card.lane, "needs");
  assert.ok(card.log.some((l) => l.text.startsWith("Refused: my permission check stopped the approved command `gh pr merge 49")));
  assert.equal((await listAsks(db)).length, 1);
  // The answer goes back to the session that reported it.
  await answerAsk(db, person, ask.id, { done: true });
  assert.ok((await inbox(db, { agent: "Web" })).some((i) => i.card_id === c.id && /Answer: Done/.test(i.text)));
  // Back with its owner, assigned (a person's answer never starts an assistant's work for it).
  assert.deepEqual([(await getCard(db, c.id)).lane, (await getCard(db, c.id)).owner], ["queued", "Web"]);
});

test("only a session reports a refusal, with one-line command and session", async () => {
  const { db } = fresh();
  const c = await working(db);
  await assert.rejects(reportRefused(db, person, c.id, { command: "x", session: "Host-Web" }), is(403));
  await assert.rejects(reportRefused(db, bot("Web"), c.id, { session: "Host-Web" }), is(400, /command is needed/));
  await assert.rejects(reportRefused(db, bot("Web"), c.id, { command: "a\nb", session: "Host-Web" }), is(400, /one line/));
  await assert.rejects(reportRefused(db, bot("Web"), c.id, { command: "x" }), is(400, /session is needed/));
  // Over MCP, and the guide tells every session to use it.
  const r = await mcp(db, { tenant: "northwind", actor: "sam via Claude" }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "report_refused", arguments: { agent: "Web", card_id: c.id, command: "git push origin v1.2.0", session: "Host-Web" } } });
  assert.equal(r.result.isError, undefined, JSON.stringify(r.result));
  assert.match((await getCard(db, c.id)).action, /^Let Host-Web run the command you approved/);
  assert.match(GUIDE, /call report_refused on that card at once/);
});

test("the Brain's own merge failure that only the person can fix comes back to them with the fix; one the session fixes does not", async () => {
  const { db } = fresh();
  // No token: the person sets it.
  let c = await working(db);
  let [ask] = (await askPerson(db, bot("Web"), c.id, [release], { repos: [REPO] })).asks;
  await answerAsk(db, person, ask.id, { approve: true }, { merge: { token: null } });
  let card = await getCard(db, c.id);
  assert.equal(card.lane, "needs");
  let open = (await listAsks(db)).filter((a) => a.card_id === c.id);
  assert.deepEqual(open.map((a) => [a.kind, a.text]), [["action", "Give the Brain its GitHub merge token, so your approvals merge"]]);
  assert.match(open[0].how, /\nIn a terminal, in the Brain's repo folder: npx wrangler secret put GITHUB_MERGE_TOKEN --env production {2}\(/);
  // The token cannot reach the repo: the person widens it.
  for (const status of [403, 404]) {
    c = await working(db);
    [ask] = (await askPerson(db, bot("Web"), c.id, [release], { repos: [REPO] })).asks;
    await answerAsk(db, person, ask.id, { approve: true }, { merge: { token: "t", fetch: github(status) } });
    open = (await listAsks(db)).filter((a) => a.card_id === c.id);
    assert.deepEqual(open.map((a) => a.text), [`Let the Brain's GitHub merge token merge in ${REPO}`], String(status));
  }
  // New commits after the approval: the session asks again, so nothing goes to the person.
  c = await working(db);
  [ask] = (await askPerson(db, bot("Web"), c.id, [release], { repos: [REPO] })).asks;
  const moved = async () => new Response(JSON.stringify({ state: "open", merged: false, head: { sha: "f".repeat(40) }, base: { ref: "main", repo: { default_branch: "main" } } }), { status: 200 });
  await answerAsk(db, person, ask.id, { approve: true }, { merge: { token: "t", fetch: moved } });
  card = await getCard(db, c.id);
  assert.deepEqual([card.lane, card.owner], ["queued", "Web"]);
  assert.match(card.action, /^Approved, but the Brain did not merge: new commits were pushed/);
  assert.equal((await listAsks(db)).filter((a) => a.card_id === c.id).length, 0);
});

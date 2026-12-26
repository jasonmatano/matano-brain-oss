// P68: a production merge is an approval ask. On Approve the Brain merges the pull request itself, at the
// commit the person approved, and only in a repo on its list. Anything else goes back to the session.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { createCard, getCard } from "../src/cards.js";
import { cleanAsk, askPerson, answerAsk, getCardWithAsks } from "../src/asks.js";
import { mergeRepos, cleanMerge, mergePr } from "../src/merge.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const SHA = "6ba70ba7f233b52f177a0b8f0dfd649c9222ca34", NEW = "fc755e8afcebec1ac22d4dcb7556b38991898d30";
const REPOS = ["acme/northwindit-site", "acme/northwind-brain"];
const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
const fresh = () => { const { d, env } = world(); seedAgents(d, ["Builder"]); return { d, env, db: tenantDb(env.DB, "northwind") }; };
const release = (merge) => ({ kind: "approval", text: "Approve releasing the new contact form to production",
  then: "The Brain merges it and the site's Deploy production runs.", how: "Merges staging into main: the new contact form and its spam check. No price or copy changes.", ...(merge ? { merge } : {}) });

// A stand-in for GitHub: the pull request as it is now, and every call made to it.
function github({ head = SHA, base = "main", def = "main", state = "open", merged = false, put = { status: 200, body: { sha: NEW, merged: true } } } = {}) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || "GET", headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
    if ((init.method || "GET") === "GET") return new Response(JSON.stringify({ state, merged, head: { sha: head }, base: { ref: base, repo: { default_branch: def } }, html_url: "https://github.com/x/y/pull/7" }), { status: 200 });
    return new Response(JSON.stringify(put.body), { status: put.status });
  };
  return { f, calls };
}

test("a merge on an ask names a repo on the Brain's list, a pull request number and the full commit, and only an approval carries one", () => {
  assert.deepEqual(mergeRepos({ MERGE_REPOS: " acme/northwindit-site, ACME/Northwind-Brain ,," }), REPOS);
  assert.deepEqual(mergeRepos({}), []);
  assert.deepEqual(cleanMerge({ repo: "ACME/northwindit-site", pr: 29, sha: SHA.toUpperCase() }, REPOS), { repo: "acme/northwindit-site", pr: 29, sha: SHA });
  const no = (m, re, repos = REPOS) => assert.throws(() => cleanMerge(m, repos), is(400, re), JSON.stringify(m));
  no({ repo: "acme/somewhere-else", pr: 29, sha: SHA }, /not one the Brain merges/);
  no({ repo: "acme/northwindit-site", pr: 29, sha: SHA }, /merges no repo/, []);
  no({ repo: "acme/northwindit-site", pr: 0, sha: SHA }, /pr is the pull request number/);
  no({ repo: "acme/northwindit-site", pr: "29", sha: SHA }, /pr is the pull request number/);
  no({ repo: "acme/northwindit-site", pr: 29, sha: "6ba70ba" }, /all 40 characters/);
  no({ repo: "acme/northwindit-site", pr: 29, sha: SHA, branch: "main" }, /not a merge field/);
  const m = { repo: "acme/northwindit-site", pr: 29, sha: SHA };
  assert.deepEqual(cleanAsk(release(m), { repos: REPOS }).merge, m);
  assert.equal(cleanAsk(release()).merge, null);
  assert.throws(() => cleanAsk({ kind: "action", text: "Run the release for the contact form", then: "It goes live.", how: "Merge the pull request on GitHub.", merge: m }, { repos: REPOS }), is(400, /only an approval/));
});

test("mergePr merges at the approved commit with a merge commit, and refuses a pull request that moved, closed or does not go to the default branch", async () => {
  const m = { repo: "acme/northwindit-site", pr: 29, sha: SHA };
  const ok = github();
  assert.deepEqual(await mergePr(m, { token: "t0k", fetch: ok.f }), { ok: true, sha: NEW });
  assert.equal(ok.calls.length, 2);
  assert.equal(ok.calls[0].url, "https://api.github.com/repos/acme/northwindit-site/pulls/29");
  assert.equal(ok.calls[1].url, "https://api.github.com/repos/acme/northwindit-site/pulls/29/merge");
  assert.equal(ok.calls[1].method, "PUT");
  assert.deepEqual(ok.calls[1].body, { sha: SHA, merge_method: "merge" });
  assert.equal(ok.calls[1].headers.authorization, "Bearer t0k");
  assert.ok(ok.calls[1].headers["user-agent"]);
  const refused = async (gh, re, token = "t0k") => { const r = await mergePr(m, { token, fetch: gh.f }); assert.equal(r.ok, false); assert.match(r.why, re); assert.ok(!gh.calls.some((c) => c.method === "PUT"), "it merged anyway"); };
  await refused(github({ head: NEW }), /new commits were pushed after you approved it/);
  await refused(github({ state: "closed" }), /closed/);
  await refused(github({ merged: true }), /already merged/);
  await refused(github({ base: "staging" }), /does not go into main/);
  await refused(github(), /no GitHub token/, "");
  const late = github({ put: { status: 409, body: { message: "Head branch was modified." } } });
  const r = await mergePr(m, { token: "t0k", fetch: late.f });
  assert.equal(r.ok, false); assert.match(r.why, /Head branch was modified/);
});

test("on Approve the Brain merges the pull request, records it, and the card goes back to its owner to watch the deploy", async () => {
  const { db } = fresh();
  const card = await createCard(db, bot, { title: "Release the contact form", owner: "Builder", lane: "progress", action: "Release it." });
  const m = { repo: "acme/northwindit-site", pr: 29, sha: SHA };
  const { asks } = await askPerson(db, bot, card.id, [release(m)], { repos: REPOS });
  assert.deepEqual(asks[0].merge, m);
  const gh = github();
  const r = await answerAsk(db, person, asks[0].id, { approve: true }, { merge: { token: "t0k", fetch: gh.f } });
  assert.equal(gh.calls.filter((c) => c.method === "PUT").length, 1);
  assert.equal(r.merged.sha, NEW);
  // Handed back by a person, a card waits in Ready for its owner to claim, as every answered card does.
  const after = await getCardWithAsks(db, card.id);
  assert.equal(after.lane, "queued"); assert.equal(after.owner, "Builder");
  assert.match(after.action, /^The Brain merged acme\/northwindit-site pull request 29/);
  assert.match(after.action, /Deploy production/);
  assert.ok(after.log.some((l) => l.actor === "Brain" && /merged acme\/northwindit-site pull request 29 at 6ba70ba/.test(l.text)));
  const ev = await db.all("SELECT state, changes_json FROM events WHERE tenant_id = ?1 AND card_id = ?2 AND changes_json LIKE '%\"merge\"%'", card.id);
  assert.equal(ev.length, 1); assert.equal(ev[0].state, "done");
});

test("when the merge cannot happen the approval stands, nothing is merged, and the card goes back with the reason and a new ask to make", async () => {
  const { db } = fresh();
  const card = await createCard(db, bot, { title: "Release the contact form", owner: "Builder", lane: "progress", action: "Release it." });
  const { asks } = await askPerson(db, bot, card.id, [release({ repo: "acme/northwindit-site", pr: 29, sha: SHA })], { repos: REPOS });
  const gh = github({ head: NEW });
  const r = await answerAsk(db, person, asks[0].id, { approve: true }, { merge: { token: "t0k", fetch: gh.f } });
  assert.equal(r.merged, null);
  const after = await getCard(db, card.id);
  assert.equal(after.lane, "queued"); assert.equal(after.owner, "Builder");
  assert.match(after.action, /^Approved, but the Brain did not merge: new commits were pushed/);
  assert.match(after.action, /ask_person/);
  const ev = await db.all("SELECT state, why FROM events WHERE tenant_id = ?1 AND card_id = ?2 AND changes_json LIKE '%\"merge\"%'", card.id);
  assert.equal(ev[0].state, "refused"); assert.match(ev[0].why, /new commits/);
});

test("Decline merges nothing", async () => {
  const { db } = fresh();
  const card = await createCard(db, bot, { title: "Release the contact form", owner: "Builder", lane: "progress", action: "Release it." });
  const { asks } = await askPerson(db, bot, card.id, [release({ repo: "acme/northwindit-site", pr: 29, sha: SHA })], { repos: REPOS });
  const gh = github();
  await answerAsk(db, person, asks[0].id, { approve: false, note: "Not this week." }, { merge: { token: "t0k", fetch: gh.f } });
  assert.equal(gh.calls.length, 0);
});

test("through the Worker: the ask takes the repo list from MERGE_REPOS and the answer uses the GITHUB_MERGE_TOKEN secret", async () => {
  const { env, db } = fresh();
  env.MERGE_REPOS = REPOS.join(",");
  env.GITHUB_MERGE_TOKEN = "secret-t0k";
  const card = await createCard(db, bot, { title: "Release the contact form", owner: "Builder", lane: "progress", action: "Release it." });
  const src = await import("node:fs").then((fs) => fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8"));
  assert.match(src, /askPerson\(db, actorOf\(who\), decodeURIComponent\(ca\[1\]\), b\.asks, \{ replaces: b\.replaces \|\| \[\], repos: mergeRepos\(env\), reply: b\.reply \?\? null \}\)/);
  assert.match(src, /answerAsk\(db, actorOf\(who\), decodeURIComponent\(ak\[1\]\), b, \{ merge: \{ token: env\.GITHUB_MERGE_TOKEN \} \}\)/);
  const mcp = await import("node:fs").then((fs) => fs.readFileSync(new URL("../src/mcp.js", import.meta.url), "utf8"));
  assert.match(mcp, /askPerson\(db, writer\(who, a\), a\.card_id, a\.asks, \{ replaces: a\.replaces \|\| \[\], repos: mergeRepos\(env\), reply: a\.reply \?\? null \}\)/);
  assert.ok(card.id && respond);
});

test("the board shows what will be merged and the button says it merges", async () => {
  const { BOARD_JS } = await import("../src/board.js");
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function askNode("), BOARD_JS.indexOf("function sendBack("));
  assert.match(fn, /text: x\.merge \? "Approve and merge" : "Approve"/);
  assert.match(fn, /"https:\/\/github\.com\/" \+ x\.merge\.repo \+ "\/pull\/" \+ x\.merge\.pr/);
  new Function(BOARD_JS);
});

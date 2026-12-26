// P176, slice 2 of the second brain (card 87536362, plan in log 18076, released by Sam 5 Dec): SOPs and runbooks.
// An SOP or runbook has a title (the task it is for), numbered steps, an owner and a review day. Entries are never
// edited: a new version names the one it replaces, which retires, so every version stays on record. Past its review
// day it comes back to its owner (a session) through check_in, or to the coordinators once a day.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { remember, recall } from "../src/knowledge.js";
import { searchLibrary } from "../src/library.js";
import { putAgent, wakeList, checkIn } from "../src/work.js";
import { BOARD_JS } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

const fresh = () => { const { d, env } = world(); return { d, env, db: tenantDb(env.DB, "northwind") }; };
const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("function " + name + "(")); return s.slice(0, s.indexOf("\n}\n") + 2); };
const onboard = { kind: "sop", title: "Onboard a new client", text: "How every new Northwind IT client is set up.", steps: ["Create the customer in Syncro", "Send the agreement", "Install the RMM agent"], owner: "Builder" };
const dayFrom = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

test("an SOP or runbook needs a title and steps; steps are a list of short lines; other kinds take no steps", async () => {
  const { db } = fresh();
  await assert.rejects(remember(db, person, { ...onboard, title: undefined }), is(400, /title/));
  await assert.rejects(remember(db, person, { ...onboard, steps: undefined }), is(400, /steps/));
  await assert.rejects(remember(db, person, { ...onboard, steps: [] }), is(400, /steps/));
  await assert.rejects(remember(db, person, { ...onboard, steps: "one, two" }), is(400, /steps/));
  await assert.rejects(remember(db, person, { ...onboard, steps: ["ok", "  "] }), is(400, /step 2/));
  await assert.rejects(remember(db, person, { ...onboard, steps: Array(41).fill("Do it") }), is(400, /40/));
  await assert.rejects(remember(db, person, { kind: "fact", text: "The office closes at five.", steps: ["x"] }), is(400, /steps/));
  await assert.rejects(remember(db, person, { ...onboard, review_on: "next week" }), is(400, /review_on/));
  const e = await remember(db, person, onboard);
  assert.deepEqual(e.steps, onboard.steps);
  assert.equal(e.owner, "Builder");
  assert.equal(e.version, 1);
  assert.equal(e.review_on, dayFrom(90), "an SOP is reviewed in 90 days unless a day is given");
  const rb = await remember(db, bot, { kind: "runbook", title: "Email going to spam", text: "When a client says mail lands in junk.", steps: ["Check SPF, DKIM and DMARC", "Check the sending IP on blocklists"], review_on: "2027-01-15" });
  assert.equal(rb.review_on, "2027-01-15");
  assert.equal(rb.owner, null);
});

test("a new version names the one it replaces, which retires; both stay on record, and the version counts up", async () => {
  const { db } = fresh();
  const v1 = await remember(db, person, onboard);
  const v2 = await remember(db, bot, { ...onboard, steps: [...onboard.steps, "Book the kickoff call"], supersedes: v1.id });
  assert.equal(v2.supersedes_id, v1.id);
  assert.equal(v2.version, 2);
  const v3 = await remember(db, person, { ...onboard, supersedes: v2.id });
  assert.equal(v3.version, 3);
  assert.deepEqual((await recall(db, { kind: "sop" })).map((k) => k.id), [v3.id], "only the newest version holds");
  assert.deepEqual((await recall(db, { kind: "sop", retired: true })).map((k) => k.id).sort(), [v1.id, v2.id, v3.id].sort(), "an old version was lost");
  await assert.rejects(remember(db, person, { ...onboard, supersedes: v1.id }), is(409, /retired/));
  const fact = await remember(db, person, { kind: "fact", text: "The office closes at five." });
  await assert.rejects(remember(db, person, { ...onboard, supersedes: fact.id }), is(400, /sop/));
  await assert.rejects(remember(db, person, { ...onboard, supersedes: "nope" }), is(404));
  await assert.rejects(remember(db, person, { kind: "fact", text: "The office closes at six.", supersedes: fact.id }), is(400, /supersedes/));
});

test("an SOP is found by a word in its steps, and the Library has a tab for SOPs and runbooks, by title", async () => {
  const { db } = fresh();
  await remember(db, person, onboard);
  await remember(db, person, { kind: "runbook", title: "Email going to spam", text: "When mail lands in junk.", steps: ["Check DMARC"] });
  await remember(db, person, { kind: "fix", title: "VPN drops", text: "Turned off the idle timeout." });
  assert.equal((await recall(db, { q: "RMM" })).length, 1, "a word in the steps did not find the SOP");
  const tab = await searchLibrary(db, { in: "sops" });
  assert.deepEqual(tab.knowledge.map((k) => k.title), ["Email going to spam", "Onboard a new client"]);
  assert.deepEqual(tab.notes, []);
  assert.deepEqual(tab.cards, []);
  assert.deepEqual((await searchLibrary(db, { in: "sops", q: "syncro" })).knowledge.map((k) => k.title), ["Onboard a new client"]);
});

test("past its review day, an SOP comes back to its owner session through check_in until a new version is saved", async () => {
  const { d, db } = fresh();
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"] });
  await putAgent(db, person, { name: "Main", provider: "claude", roles: ["Coordinator"] });
  const due = await remember(db, person, { ...onboard, review_on: dayFrom(-1) });
  const later = await remember(db, person, { ...onboard, title: "Offboard a client", review_on: dayFrom(30) });
  const nobody = await remember(db, person, { kind: "runbook", title: "Printer offline", text: "When the office printer drops.", steps: ["Power cycle it"], review_on: dayFrom(-2) });
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-2 days')").run();
  const items = (await wakeList(db)).agents.flatMap((a) => a.items.map((i) => [a.agent, i.kind, i.entry_id]));
  assert.deepEqual(items.filter((i) => i[1] === "sop_review").sort(), [["Builder", "sop_review", due.id], ["Main", "sop_review", nobody.id]].sort());
  assert.ok(!items.some((i) => i[2] === later.id));
  const told = await checkIn(db, bot, "Builder");
  assert.deepEqual(told.to_review.map((k) => k.id), [due.id]);
  assert.match(told.do_now, /review/i);
  await remember(db, bot, { ...onboard, supersedes: due.id });
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-2 days')").run();
  assert.equal((await checkIn(db, bot, "Builder")).to_review, undefined, "a reviewed SOP still came back");
});

test("over HTTP and MCP: an SOP is saved with its steps and listed in the SOPs tab", async () => {
  const { env } = fresh();
  const call = (path, { method = "GET", body } = {}) => respond(new Request(`https://brain.test${path}`, {
    method, headers: { "content-type": "application/json", "x-brain-tenant": "northwind", "x-brain-actor": "sam", "x-brain-role": "owner" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env);
  const r = await call("/api/knowledge", { method: "POST", body: onboard });
  assert.equal(r.status, 201);
  const lib = await (await call("/api/library?in=sops")).json();
  assert.deepEqual(lib.knowledge.map((k) => k.steps.length), [3]);
  const src = readFileSync(new URL("../src/mcp.js", import.meta.url), "utf8");
  assert.match(src, /name: "remember"[\s\S]*?steps: \{ type: "array"/);
  assert.match(src, /name: "remember"[\s\S]*?supersedes: \{ type: "string"/);
  assert.match(src, /name: "remember"[\s\S]*?review_on: \{ type: "string"/);
});

test("the Library page: an SOPs and runbooks tab with numbered steps, Add an SOP, Add a runbook and New version", () => {
  const lib = fn("drawLibrary");
  assert.match(BOARD_JS, /\["sops", "SOPs and runbooks"\]/);
  assert.match(lib, /el\("ol"/, "steps are not a numbered list");
  assert.match(BOARD_JS, /Add an SOP/);
  assert.match(BOARD_JS, /Add a runbook/);
  assert.match(BOARD_JS, /New version/);
  assert.match(BOARD_JS, /Review due/);
});

test("capture: SOP and Runbook kinds; the first line is the title and each next line a step", () => {
  const cap = fn("captureBox");
  const kinds = [...cap.matchAll(/\["(\w+)", "([^"]+)", "[^"]*"\]/g)].map((m) => m[1]);
  assert.deepEqual(kinds.slice(-2), ["sop", "runbook"]);
  assert.match(cap, /k === "sop" \|\| k === "runbook"/);
  assert.match(cap, /steps: lines\.slice\(1\)/);
});

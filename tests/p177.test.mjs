// P177 (card a5e83027, Sam 5 Dec 12:14 AM ET: "have a coordinator classify what Sam types, setting the kind
// automatically, instead of Sam picking it"). The capture box's first kind is Auto: it files the words in the Inbox
// as a capture card, and a coordinator (or a person) sets the kind with sort_capture. A card kind changes the same
// card; a note, an SOP or a runbook is kept where it belongs and the capture card closes saying where.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { createCard, getCard } from "../src/cards.js";
import { putAgent, checkIn } from "../src/work.js";
import { listNotes } from "../src/notes.js";
import { recall } from "../src/knowledge.js";
import { CAPTURE_AREA, fileCapture, sortCapture } from "../src/capture.js";
import { BOARD_JS } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" };
const lead = { name: "sam via Claude", kind: "assistant", agent: "Main" };
const builder = { name: "sam via Claude", kind: "assistant", agent: "Builder" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("function " + name + "(")); return s.slice(0, s.indexOf("\n}\n") + 2); };
const fresh = async () => {
  const { d, env } = world();
  const db = tenantDb(env.DB, "northwind");
  await putAgent(db, person, { name: "Main", provider: "claude", roles: ["Coordinator"] });
  await putAgent(db, person, { name: "Builder", provider: "claude", roles: ["Engineer"] });
  return { d, env, db };
};

test("Auto files the words in the Inbox as a capture card, and coordinators see it as one to set the kind of", async () => {
  const { db } = await fresh();
  await assert.rejects(fileCapture(db, person, { text: "  " }), is(400, /words/));
  const c = await fileCapture(db, person, { text: "The office printer is jammed again\nIt says tray 2.", page: "/board" });
  assert.equal(c.lane, "inbox");
  assert.equal(c.area, CAPTURE_AREA);
  assert.equal(c.title, "The office printer is jammed again");
  assert.match(c.action, /sort_capture/);
  const told = await checkIn(db, lead, "Main");
  const mine = told.to_sort.find((x) => x.id === c.id);
  assert.equal(mine.set_kind, true, "a capture card was not marked as one whose kind to set");
  assert.match(told.do_now, /sort_capture/);
});

test("a card kind turns the same card into that kind, with the same lane, owner and action as picking it by hand", async () => {
  const { db } = await fresh();
  const a = await fileCapture(db, person, { text: "The office printer is jammed again" });
  const p = await sortCapture(db, lead, a.id, { kind: "issue", owner: "Builder" });
  assert.deepEqual([p.type, p.lane, p.owner, p.priority, p.area], ["problem", "queued", "Builder", "high", null]);
  assert.equal(p.title, "Problem: The office printer is jammed again");
  const b = await fileCapture(db, person, { text: "Renew the domain for Plain Cookies" });
  const t = await sortCapture(db, lead, b.id, { kind: "todo" });
  assert.deepEqual([t.type, t.lane, t.owner], ["todo", "needs", null]);
  const f = await sortCapture(db, lead, (await fileCapture(db, person, { text: "A dark mode for the board" })).id, { kind: "feature" });
  assert.deepEqual([f.type, f.lane, f.title], ["feature", "backlog", "Feature: A dark mode for the board"]);
  const bp = await sortCapture(db, person, (await fileCapture(db, person, { text: "The Library tab is blank on my phone" })).id, { kind: "problem" });
  assert.deepEqual([bp.type, bp.lane, bp.area, bp.role], ["problem", "queued", "Board", "Engineer"]);
  const i = await sortCapture(db, lead, (await fileCapture(db, person, { text: "What if clients could book a call from the report" })).id, { kind: "idea" });
  assert.deepEqual([i.type, i.area, i.role], ["idea", "Idea", "Reviewer"]);
  const log = (await getCard(db, a.id)).log.map((l) => l.text).join("\n");
  assert.match(log, /Kind set to Problem by Main/, "the card does not say which kind was set and by whom");
});

test("a note, an SOP or a runbook is kept where it belongs, and the capture card closes saying where", async () => {
  const { db } = await fresh();
  const n = await fileCapture(db, person, { text: "Lunch with Max went well, he wants a proposal by Friday" });
  const closed = await sortCapture(db, lead, n.id, { kind: "business" });
  assert.equal(closed.lane, "done");
  assert.match(closed.summary, /business note/i);
  assert.deepEqual((await listNotes(db, { kind: "business" })).map((x) => x.text), ["Lunch with Max went well, he wants a proposal by Friday"]);
  const s = await fileCapture(db, person, { text: "Onboard a new client\nCreate the customer in Syncro\nSend the agreement" });
  await sortCapture(db, lead, s.id, { kind: "sop" });
  const [sop] = await recall(db, { kind: "sop" });
  assert.deepEqual([sop.title, sop.steps], ["Onboard a new client", ["Create the customer in Syncro", "Send the agreement"]]);
  const one = await fileCapture(db, person, { text: "Just one line here" });
  await assert.rejects(sortCapture(db, lead, one.id, { kind: "runbook" }), is(400, /step/));
  assert.equal((await getCard(db, one.id)).lane, "inbox", "a refused sort changed the card");
});

test("only a coordinator or a person sorts, only a capture card, and only once", async () => {
  const { db } = await fresh();
  const c = await fileCapture(db, person, { text: "The office printer is jammed again" });
  await assert.rejects(sortCapture(db, builder, c.id, { kind: "issue" }), is(403, /coordinator/));
  await assert.rejects(sortCapture(db, lead, c.id, { kind: "chore" }), is(400, /kind is one of/));
  await assert.rejects(sortCapture(db, lead, c.id, { kind: "issue", owner: "Nobody" }), is(400, /Nobody/));
  const plain = await createCard(db, person, { title: "A plain card" });
  await assert.rejects(sortCapture(db, lead, plain.id, { kind: "todo" }), is(409, /capture/));
  await sortCapture(db, lead, c.id, { kind: "todo" });
  await assert.rejects(sortCapture(db, lead, c.id, { kind: "issue" }), is(409, /capture/));
  await assert.rejects(sortCapture(db, lead, "nope", { kind: "todo" }), is(404));
});

test("over HTTP and MCP: Auto is filed and sorted", async () => {
  const { env } = await fresh();
  const call = (path, body) => respond(new Request(`https://brain.test${path}`, {
    method: "POST", headers: { "content-type": "application/json", "x-brain-tenant": "northwind", "x-brain-actor": "sam", "x-brain-role": "owner" }, body: JSON.stringify(body),
  }), env);
  const r = await call("/api/captures", { text: "Renew the domain for Plain Cookies" });
  assert.equal(r.status, 201);
  const { card } = await r.json();
  const s = await call("/api/cards/" + card.id + "/sort", { kind: "todo" });
  assert.equal(s.status, 200);
  assert.equal((await s.json()).card.type, "todo");
  const src = readFileSync(new URL("../src/mcp.js", import.meta.url), "utf8");
  assert.match(src, /name: "sort_capture"[\s\S]*?kind: \{ type: "string", enum: Object\.keys\(SORT_KINDS\) \}/);
});

test("the capture box: Auto is first and the default, and it sends to /api/captures", () => {
  const cap = fn("captureBox");
  const kinds = [...cap.matchAll(/\["(\w+)", "([^"]+)", "[^"]*"\]/g)].map((m) => m[1]);
  assert.equal(kinds[0], "auto");
  assert.match(cap, /store\.get\("brain\.capKind3", "auto"\)/);
  assert.match(cap, /\/api\/captures/);
});

// P193 (Sam 7 Dec, after P191): "under Board, when I open something under Needs You, if I hit Save, it closes it and
// brings the thing back up to the top. It should just let me save and continue working on that card." Three causes:
// the board read itself again every 30 seconds and redrew Needs you whenever any card changed, which shut a step's
// open box and lost its words; the redraw showed steps already marked done as not done, from the card as first read;
// and a tab opened before a release kept running the old page, which closed the ask on every step.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS, BUILD, buildOf, boardScript } from "../src/board.js";
import { respond } from "../src/index.js";
import { world } from "./helpers/d1.mjs";

const between = (a, b) => BOARD_JS.slice(BOARD_JS.indexOf(a), BOARD_JS.indexOf(b, BOARD_JS.indexOf(a)));

test("the board does not redraw Needs you while a box there is open or has words in it", () => {
  const busy = new Function("document", between("const needsBusy", "\n") + "; return needsBusy;");
  const doc = (open, words) => ({ querySelector: (s) => (s.includes(".stepreply") && open ? {} : null), querySelectorAll: () => (words ? [{ value: "half typed" }] : [{ value: "  " }]) });
  assert.equal(busy(doc(false, false))(), false);
  assert.equal(busy(doc(true, false))(), true, "an open step box was redrawn away");
  assert.equal(busy(doc(false, true))(), true, "words typed in Needs you were redrawn away");
  const refresh = between("async function refreshBoard", "setInterval(refreshBoard");
  assert.equal((refresh.match(/needsBusy\(\)/g) || []).length, 2, "checked before reading and again before drawing");
});

test("steps done in Needs you stay done when the board redraws", () => {
  const ask = between("function askNode(", "// The results written on the steps");
  // The done steps are kept on the card read once for the ask, so a redraw from the same card keeps them.
  // P238: kept per ask, not per card, so one review's steps never show on another's.
  assert.match(ask, /\(mine\.doneMaps \|\| \(mine\.doneMaps = \{\}\)\)\[x\.id\] \|\| \(mine\.doneMaps\[x\.id\] = doneSteps\(mine, x\.asked_at, x\.id\)\)/);
});

test("a tab running an older page is told the Brain was updated", async () => {
  assert.notEqual(buildOf("a"), buildOf("b"));
  assert.equal(BUILD, buildOf(BOARD_HTML + BOARD_JS), "a change to the page or its styles is a new build");
  assert.ok(boardScript().includes(`const BUILD = "${BUILD}";`));
  const { env } = world();
  const r = await respond(new Request("https://brain.test/api/me", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam" } }), env);
  assert.equal(r.headers.get("x-brain-build"), BUILD);
  const js = await respond(new Request("https://brain.test/board.js", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam" } }), env);
  assert.ok((await js.text()).includes(`const BUILD = "${BUILD}";`), "the served page does not know its own build");
  // api() notices a different build on any answer, once.
  const make = new Function("fetch", "showSignIn", "newBuild", "BUILD", between("async function api(", "let buildTold") + "; return api;");
  let told = 0;
  const fake = (b) => async () => ({ ok: true, status: 200, headers: new Headers({ "x-brain-build": b }), json: async () => ({}) });
  await make(fake("same"), () => {}, () => told++, "same")("/api/x");
  assert.equal(told, 0);
  await make(fake("newer"), () => {}, () => told++, "same")("/api/x");
  assert.equal(told, 1);
});

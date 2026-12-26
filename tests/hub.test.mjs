// P100: an always-open queue (card f71eab8b). Sam keeps the Brain up all day in a thin window beside his
// monitor: it refreshes itself, shows how many things wait on him, and Chrome tells him when a new one arrives.
import test from "node:test";
import assert from "node:assert/strict";
import { respond } from "../src/index.js";
import { BOARD_JS, BOARD_HTML } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

test("/hub is the board page for a signed-in person, and only the sign-in form otherwise", async () => {
  const { env } = world();
  const as = { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com" } };
  const r = await respond(new Request("https://brain.test/hub", as), env);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<script src="\/board\.js"><\/script>/);
  delete env.DEV_AUTH;
  assert.doesNotMatch(await (await respond(new Request("https://brain.test/hub"), env)).text(), /board\.js/);
});

test("the hub is the queue in a slim layout that checks for new asks on its own and notifies through the browser", () => {
  new Function(BOARD_JS);
  assert.match(BOARD_JS, /p === "\/hub"/, "the hub is a view");
  assert.match(BOARD_JS, /classList\.toggle\("hub", v === "hub"\)/, "the hub has its own slim layout");
  assert.match(BOARD_HTML, /\.hub /, "slim layout styles");
  // It checks on a timer, even when the window is in the background, so a notification can come when it is not in front.
  assert.match(BOARD_JS, /setInterval\(watchQueue, QUEUE_CHECK_MS\)/);
  assert.match(BOARD_JS, /const QUEUE_CHECK_MS = 30000/);
  // A new ask is one not seen before, remembered across reloads, so reopening the hub does not repeat old ones.
  assert.match(BOARD_JS, /store\.get\("seenAsks"/);
  assert.match(BOARD_JS, /new Notification\(/);
  assert.match(BOARD_JS, /Notification\.requestPermission\(\)/);
  // It never redraws under a half-typed answer, and the tab title carries the count.
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("async function watchQueue("), BOARD_JS.indexOf("setInterval(watchQueue"));
  assert.match(fn, /writing\(\)/);
  assert.match(fn, /document\.title = /);
  // My queue offers the hub as its own narrow window.
  assert.match(BOARD_JS, /window\.open\("\/hub", "brain-hub", "popup/);
});

test("the first queue check runs as soon as the person is signed in, not after the first 30 seconds", () => {
  const start = BOARD_JS.slice(BOARD_JS.lastIndexOf('me = (await api("/api/me")).data'));
  assert.match(start, /await route\(\);\s*\n(\s*\/\/[^\n]*\n)*\s*watchQueue\(\);/);
  new Function(BOARD_JS);
});

// P103 made these one unit; P234 made that unit the open requests, not the cards.
test("My queue, its badge and the hub count the same thing as Needs you: open requests", () => {
  const q = BOARD_JS.slice(BOARD_JS.indexOf("async function drawQueue("), BOARD_JS.indexOf("const KIND = "));
  assert.match(q, /const open = asks\.length \+ vague\.length/);
  assert.match(q, /\$\("#queue-n"\)\.textContent = open/);
  const w = BOARD_JS.slice(BOARD_JS.indexOf("async function watchQueue("), BOARD_JS.indexOf("setInterval(watchQueue"));
  assert.match(w, /needCount\(cards, asks\)/);
  new Function(BOARD_JS);
});

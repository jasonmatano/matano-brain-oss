// P188 (card 7fd9284b, Helper2's overnight watch, 7 Dec): the Board showed 0 in every lane and the "this board is empty"
// welcome twice in a row while My queue and the activity feed showed the cards were there. load() read a card list
// the Worker did not give back (an error answer, or a fetch that failed) as an empty board. A failed read now keeps
// the cards already shown, never draws the welcome, says the board did not load, and tries again on its own.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

// The real load() from the page, run against a stub api() and a stub clock.
function harness(answers) {
  const start = BOARD_JS.indexOf("let early = null;");
  const end = BOARD_JS.indexOf("// Whether nudges are reaching the assistants");
  assert.ok(start > 0 && end > start, "load() not found");
  const src = BOARD_JS.slice(start, end);
  const timers = [], renders = [];
  const counts = { "#queue-n": { textContent: "" }, "#pend-n": { textContent: "" }, "#q": { value: "" } };
  const api = async (path) => {
    if (path === "/api/asks") return { ok: true, data: { asks: [] } };
    const a = answers.shift();
    if (a instanceof Error) throw a;
    return a;
  };
  const make = new Function("$", "api", "view", "render", "setTimeout", "setPend", "state",
    "let cards = state.cards;\n" + src + "\nreturn { load, get cards() { return cards; }, get failed() { return boardFailed; }, setEarly(p) { early = p; } };");
  const page = make((s) => counts[s], api, () => "board", () => renders.push(1), (fn, ms) => timers.push({ fn, ms }), () => {}, { cards: [] });
  return { page, timers, renders };
}
const card = (id, lane = "progress") => ({ id, lane, version: 1, title: id });

test("an error answer for the card list is not an empty board: the cards shown stay, and it tries again", async () => {
  const { page, timers } = harness([
    { ok: true, status: 200, data: { cards: [card("a"), card("b", "needs")] } },
    { ok: false, status: 500, data: { error: "internal error" } },
  ]);
  await page.load();
  assert.equal(page.cards.length, 2);
  assert.equal(page.failed, false);
  await page.load();
  assert.equal(page.cards.length, 2, "a failed read wiped the cards");
  assert.equal(page.failed, true);
  assert.equal(timers.length, 1, "no retry was scheduled");
  assert.equal(timers[0].ms, 2000);
});

test("a fetch that throws, or an answer with no card list, counts as failed, and retries stop after three", async () => {
  const { page, timers } = harness([new Error("network"), { ok: true, status: 200, data: {} }, { ok: false, status: 503, data: {} }, { ok: false, status: 503, data: {} }]);
  for (let i = 0; i < 4; i++) await page.load();
  assert.equal(page.failed, true);
  assert.deepEqual(timers.map((t) => t.ms), [2000, 5000, 15000]);
});

test("the early read sent before /api/me can fail too, and a later good read clears the failure", async () => {
  const { page, timers } = harness([{ ok: true, status: 200, data: { cards: [card("c")] } }]);
  page.setEarly(Promise.resolve({ ok: false, data: {} }));
  await page.load();
  assert.equal(page.failed, true);
  await timers[0].fn();
  assert.equal(page.failed, false);
  assert.deepEqual(page.cards.map((c) => c.id), ["c"]);
});

test("the board draws the welcome only when the list really came back empty", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function render() {"), BOARD_JS.indexOf("const shown = areaFilter"));
  assert.match(fn, /if \(!cards\.length && !q\) \{ if \(!boardFailed\) root\.append\(welcome\(\)\); return; \}/);
  assert.match(fn, /The board did not load just now/);
  assert.match(BOARD_JS, /early = api\("\/api\/cards\?limit=1000&slim=1"\)\.catch\(\(\) => \(\{ ok: false, data: \{\} \}\)\)/);
  new Function(BOARD_JS);
});

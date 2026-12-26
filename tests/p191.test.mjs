// P191 (card 40bb4637, Sam 7 Dec): "When I'm in my queue under Needs Me and I have the card open, every time I mark a
// step done, it closes the card and brings me back up to the top. I should be able to live interact with it without it
// refreshing, unless I do a save of all steps done, hand it back, or I click Send Back." In a list (Needs you on the
// board, My queue) a step marked done, or a result or a comment on it, changes that step's row in place. Only an
// answer, a hand back or a send back moves on.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

const src = BOARD_JS.slice(BOARD_JS.indexOf('const DONE_STEP = "Done: step "'), BOARD_JS.indexOf("// When the card's next step last changed"));

// A small stand in for the page: enough of el() for stepRow to build its row and for a test to press its buttons.
function harness() {
  const posted = [];
  const el = (tag, attrs = {}, ...kids) => {
    const n = { tag, attrs, kids: kids.flat().filter((k) => k != null), hidden: !!attrs.hidden, disabled: !!attrs.disabled, value: "", listeners: {},
      addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }, focus() {}, replaceWith(x) { this.replacedBy = x; } };
    if (attrs.onclick) n.listeners.click = [attrs.onclick];
    n.click = async () => { for (const f of n.listeners.click || []) await f({ preventDefault() {} }); };
    return n;
  };
  const env = {
    el, posted, toasts: [],
    api: async (url, o) => { posted.push({ url, body: o && o.body }); return { ok: true, data: {} }; },
    rich: (t) => [String(t)],
    picker: () => ({ btn: null, input: null, rec: null, list: null, paste() {}, count: () => 0, take: () => [] }),
  };
  const make = new Function("env", `const { el, api, rich, picker } = env; const toast = (t) => env.toasts.push(t);
    const window = { scrollY: 0, scrollTo() {} }; const openPage = async () => { env.reopened = true; };
    const uploadAll = async () => []; const change = async () => ({}); const handedBack = () => ({}); const nextMine = () => null; const go = () => {};
    const BT = "\\x60"; const STEP_HEAD = /^$/;
    ${src}
    return { stepRow, doneSteps };`);
  return { env, ...make(env) };
}
const find = (n, test) => { if (!n || typeof n !== "object") return null; if (test(n)) return n; for (const k of n.kids || []) { const f = find(k, test); if (f) return f; } return null; };
const button = (row, word) => find(row, (n) => n.tag === "button" && String(n.attrs.text || "").startsWith(word));

test("Mark done in a list changes the step in place and does not close the ask", async () => {
  const { env, stepRow } = harness();
  let moved = 0;
  const card = { id: "c1", lane: "needs", owner: "Brain-Build", log: [] }, done = new Map();
  const row = stepRow(card, { text: "Open Outlook", subs: [] }, 1, 3, done, () => { moved++; });
  await button(row, "Mark done").click();
  assert.equal(env.posted.length, 1, "the Done line was not saved");
  assert.equal(moved, 0, "marking a step done still closes the ask and redraws the list");
  assert.ok(row.replacedBy, "the step row was not redrawn in place");
  assert.equal(row.replacedBy.attrs.class, "stepdone", "the redrawn step does not show as done");
  assert.ok(done.has("Open Outlook"), "the hand back would not carry this step as done");
});

test("a result saved on a step stays in place and goes back with the hand back", async () => {
  const { env, stepRow } = harness();
  let moved = 0;
  const done = new Map();
  const row = stepRow({ id: "c1", lane: "needs", log: [] }, { text: "Run the test", subs: [] }, 2, 3, done, () => { moved++; });
  const send = find(row, (n) => n.tag === "button" && n.attrs.text === "Save result, step done");
  const box = find(row, (n) => n.tag === "textarea" && String(n.attrs["aria-label"]).startsWith("Result of step"));
  box.value = "It printed OK";
  for (const f of send.listeners.click) await f();
  assert.equal(moved, 0, "saving a result still closes the ask");
  assert.equal(done.get("Run the test"), "It printed OK");
  assert.match(env.posted[0].body.text, /Result: It printed OK$/);
});

test("on the card's own page a step done still reads the card again, keeping the place on the page", async () => {
  const { env, stepRow } = harness();
  const row = stepRow({ id: "c1", lane: "needs", log: [] }, { text: "Open Outlook", subs: [] }, 1, 1, new Map());
  await button(row, "Mark done").click();
  assert.equal(env.reopened, true);
});

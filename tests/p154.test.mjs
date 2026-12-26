// P154 (card 9fb04b4f, Helper2 logs 17092 and 17101, 3 Dec): the recheck of P153 and the card page, Notes and Ideas review.
// 1. The wrong-pick prompt did not hold the send: both of its buttons filed, and Escape filed too.
// 2. Waiting on was cut off mid word, with no way to read or copy the rest.
// 3. An empty Due showed the browser's mm/dd/yyyy instead of saying there is no due date.
// 4. Previous, Next and an idea's link changed the address at once and left the old card on screen until the new one came.
// 5. An idea's title showed twice when the idea is one line.
// 6. A search that matched nothing left blank space.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("function " + name + "(")); return s.slice(0, s.indexOf("\n}\n") + 2); };

// Just enough DOM to run the prompt: elements with children, attributes, listeners and remove().
function fakeDom() {
  const listeners = {};
  const mk = (tag) => {
    const e = { tag, kids: [], attrs: {}, on: {}, parent: null, textContent: "",
      setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(t, f) { (this.on[t] ||= []).push(f); },
      append(...k) { for (const c of k) { if (typeof c === "object") c.parent = this; this.kids.push(c); } },
      remove() { if (this.parent) this.parent.kids = this.parent.kids.filter((x) => x !== this); }, focus() {},
      click() { for (const f of this.on.click || []) f({ target: this }); } };
    return e;
  };
  const body = mk("body");
  const win = { addEventListener(t, f) { (listeners[t] ||= []).push(f); }, removeEventListener(t, f) { listeners[t] = (listeners[t] || []).filter((x) => x !== f); },
    press(key) { const e = { key, preventDefault() {}, stopPropagation() { this.stopped = true; } }; for (const f of listeners.keydown || []) f(e); return e; } };
  const document = { body, activeElement: null, createElement: mk, addEventListener: win.addEventListener, removeEventListener: win.removeEventListener };
  const el = new Function("document", BOARD_JS.match(/^const el = .*$/m)[0] + "\nreturn el;")(document);
  const buttons = () => { const out = []; const walk = (n) => { if (n.tag === "button") out.push(n); (n.kids || []).forEach((k) => typeof k === "object" && walk(k)); }; walk(body); return out; };
  return { document, window: win, el, body, buttons };
}
const loadChoose = (d) => new Function("document", "window", "el", fn("choose") + "\nreturn choose;")(d.document, d.window, d.el);

test("the wrong-pick prompt has a way back: Escape, a click outside or Not yet answer null", async () => {
  for (const how of ["escape", "outside", "back"]) {
    const d = fakeDom(), choose = loadChoose(d);
    const p = choose("This reads like a problem.", "File as a problem", "Keep it as an idea");
    const box = d.body.kids[0];
    assert.equal(d.buttons().length, 3, "two ways forward and one back");
    if (how === "escape") assert.ok(d.window.press("Escape").stopped, "Escape stops at the prompt and does not also close the box under it");
    if (how === "outside") for (const f of box.on.click) f({ target: box });
    if (how === "back") d.buttons()[2].click();
    assert.equal(await p, null, how);
    assert.equal(d.body.kids.length, 0, "the prompt is gone");
  }
  const d = fakeDom(), choose = loadChoose(d);
  const p = choose("q", "File as a problem", "Keep it as an idea"); d.buttons()[1].click();
  assert.equal(await p, "Keep it as an idea");
});

test("the capture box sends nothing until the prompt is answered with a way forward", () => {
  const cap = fn("captureBox");
  assert.match(cap, /await choose\(/);
  assert.match(cap, /if \(pick2 === null\) return box\.focus\(\)/, "Not yet leaves the words in the box and files nothing");
  assert.doesNotMatch(cap, /await sure\(/);
  // A second click or Ctrl+Enter while the prompt is open does not start a second send.
  assert.match(cap, /if \(send\.disabled\) return;\s*send\.disabled = true;/);
});

test("the plain yes or no prompt also stops Escape from closing the box under it", () => {
  assert.match(fn("sure"), /window\.addEventListener\("keydown", key, true\)/);
  assert.match(fn("sure"), /e\.stopPropagation\(\)/);
});

test("Waiting on wraps to show all of it, and has a Copy button", () => {
  const page = fn("drawPage");
  assert.match(page, /field\("waiting", c\.lane === "parked" \? "Parked because" : "Waiting on", "textarea", "wrapf"\)/);
  assert.match(page, /if \(key === "waiting"\) \{/);
});

test("an empty date says No due date in words, and opens the date box when clicked", () => {
  const page = fn("drawPage");
  assert.match(page, /key === "due" \? "No due date" : "No day set"/);
  assert.match(page, /none\.replaceWith\(i\)/);
});

test("moving to another card says it is loading, instead of leaving the old card on screen", () => {
  assert.match(fn("route"), /if \(!current \|\| current\.id !== cardPath\(\)\) \{[^}]*"Loading the card\\u2026"/);
});

test("a one-line idea shows its title once", () => {
  assert.match(fn("drawIdeas"), /i\.idea\.trim\(\) !== i\.title\.trim\(\) \? el\("p", \{\}, \.\.\.rich\(i\.idea\)\) : null/);
});

test("a search that matches nothing says so", () => {
  const s = fn("listSearch");
  assert.match(s, /none\.hidden = !\(words\.length && !shown\)/);
  assert.match(s, /" match\. Clear the search to see all "/);
});

test("the step buttons say how they differ", () => {
  assert.match(BOARD_JS, /text: was \? "Done" : "Mark done", title: "Mark this step done, with nothing to add"/);
  assert.match(BOARD_JS, /text: result \? "Change result" : "Done, with a note", title: "Mark this step done and write what you found"/);
});

// P155 (Helper2 log 17138): closing the date box without picking a day left mm/dd/yyyy on screen until a reload.
test("leaving the date box empty puts No due date back", () => {
  const page = fn("drawPage");
  assert.match(page, /i\.addEventListener\("blur", \(\) => setTimeout\(\(\) => \{ if \(!i\.value && document\.activeElement !== i && i\.isConnected\) i\.replaceWith\(none\); \}, 250\)\)/);
  assert.match(page, /e\.key === "Escape" && !i\.value && i\.isConnected\) \{ e\.stopPropagation\(\); i\.replaceWith\(none\)/);
});

// P156: an empty Waiting on shows no Copy button, so a card that waits on nothing has no clutter there.
test("Waiting on shows Copy only when there is something to copy", () => {
  const page = fn("drawPage");
  assert.match(page, /const wcopy = copyBtn\(\(\) => input\.value\.trim\(\), "what it waits on"\); wcopy\.hidden = !input\.value\.trim\(\)/);
  assert.match(page, /input\.addEventListener\("input", \(\) => \{ wcopy\.hidden = !input\.value\.trim\(\); \}\)/);
});

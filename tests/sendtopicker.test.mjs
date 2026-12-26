// P130 (card 9fb04b4f, Helper2's live check 3 Dec): the card page's "Message an assistant" Send to was still a plain
// dropdown of names. It became a type-to-search box with each agent's roles and whether it is here.
// P151 (Sam, 3 Dec, card 0fb3f3b6): he still could not send to a different agent. The box used the browser's own
// datalist, which lists only names matching what is already in the box. The box starts on the card's owner, so it
// offered the owner alone, and Safari drew no list at all. The Brain now draws its own list (combo), every agent
// shown as soon as the box is clicked, filtered only once the person types.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS, BOARD_HTML } from "../src/board.js";

const fn = (name) => { const s = BOARD_JS.slice(BOARD_JS.indexOf("function " + name + "(")); return s.slice(0, s.indexOf("\n}\n") + 2); };

test("no picker leans on the browser's datalist", () => {
  assert.doesNotMatch(BOARD_JS, /el\("datalist"/);
  assert.doesNotMatch(BOARD_JS, /list: listId|setAttribute\("list"/);
});

test("Message an assistant, Send back and Owner all use the Brain's own list", () => {
  assert.match(fn("messageBox"), /combo\(to, /);
  assert.match(fn("sendBack"), /combo\(to, /);
  assert.match(fn("ownerField"), /combo\(input, /);
  assert.match(fn("messageBox"), /label: \(n === c\.owner \? "Holds this card · " : ""\) \+ \(a \? agentLabel\(a\) : "A name on this card"\)/);
  assert.match(fn("messageBox"), /body\.to = to\.value\.trim\(\)/);
});

test("Message an assistant refuses a name that is not an agent, so a line never waits on nobody", () => {
  assert.match(fn("messageBox"), /Pick an agent from the list/);
});

// Run the combo in a tiny fake page: the list must hold every agent on focus even when the box already has a name.
function fakeDom() {
  class Node_ { constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.listeners = {}; this.hidden = false; this.className = ""; this.textContent = ""; this.value = ""; }
    append(...k) { for (const x of k) if (x != null) this.children.push(x); } replaceChildren(...k) { this.children = []; this.append(...k); }
    setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k]; } removeAttribute(k) { delete this.attrs[k]; }
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); } dispatchEvent(e) { for (const f of this.listeners[e.type] || []) f(e); return true; }
    get parentNode() { return null; } scrollIntoView() {} }
  const el = (tag, props = {}, ...kids) => { const n = new Node_(tag); for (const [k, v] of Object.entries(props)) { if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else if (k === "hidden") n.hidden = v; else n.setAttribute(k, v); } n.append(...kids); return n; };
  return el;
}
test("the list shows every agent on focus, and filters only once the person types", () => {
  const el = fakeDom();
  const combo = new Function("el", "Event", fn("combo") + "\nreturn combo;")(el, class { constructor(type) { this.type = type; this.isTrusted = false; } });
  const input = el("input"); input.value = "Business-Main";
  const items = [{ value: "Business-Main", label: "Coordinator" }, { value: "Host-Gallery", label: "Engineer" }, { value: "Helper2", label: "Coordinator" }];
  const wrap = combo(input, () => items);
  const list = wrap.children.find((k) => k.tag === "ul");
  input.dispatchEvent({ type: "focus", isTrusted: true });
  assert.equal(list.hidden, false, "the list opens on focus");
  assert.equal(list.children.length, 3, "every agent shows, not only the one already in the box");
  input.value = "galle"; input.dispatchEvent({ type: "input", isTrusted: true });
  assert.deepEqual(list.children.map((li) => li.children[0].textContent), ["Host-Gallery"]);
  let changed = 0; input.addEventListener("change", () => changed++);
  list.children[0].dispatchEvent({ type: "mousedown", preventDefault() {} });
  assert.equal(input.value, "Host-Gallery"); assert.equal(list.hidden, true); assert.equal(changed, 1);
});

test("the list is styled", () => {
  assert.match(BOARD_HTML, /\.combolist\{/);
});

test("Notes and Ideas show their search box even before there is anything in them", () => {
  assert.match(BOARD_JS, /class: "empty", text: "No notes yet\.[^"]*" \}\)\); listSearch\("article\.note", "notes"\); return; \}/);
  assert.match(BOARD_JS, /class: "empty", text: "No ideas yet\.[^"]*" \}\)\); listSearch\("article\.idea", "ideas"\); return; \}/);
});

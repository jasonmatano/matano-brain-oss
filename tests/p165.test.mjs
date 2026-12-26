// P165 (card 7fd9284b, Sam approved the layout 4 Dec 15:22 "Approved, but build now"; Helper2 log 17644 point 1):
// one top bar. My queue, Hub and Board up top, everything else behind one More menu, on a phone and on the web.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

const navHtml = (id) => { const s = BOARD_HTML.slice(BOARD_HTML.indexOf('<nav id="' + id + '"')); return s.slice(0, s.indexOf("</nav>")); };
const views = (html) => [...html.matchAll(/data-v="([a-z]+)"/g)].map((m) => m[1]);

// P189 (card 43c9d820, Sam 7 Dec): "the top header should have more items visible on desktop." My queue, Hub and
// Board are always up top; the rest join them only on a wide screen, so a phone still shows just the three.
test("the top bar holds My queue, Hub and Board at every width, and more views only on a wide screen", () => {
  const nav = navHtml("nav");
  assert.deepEqual(views(nav.replace(/<a class="wide[^>]*>[^]*?<\/a>/g, "")), ["queue", "hub", "board"]);
  assert.deepEqual(views(nav), ["queue", "hub", "board", "pending", "projects", "agents", "week"]);
});

test("every other view sits in the More menu, and none is lost", () => {
  const more = views(navHtml("morenav"));
  assert.deepEqual(more, ["pending", "clients", "roles", "projects", "agents", "library", "map", "week", "knowledge"]);
  // The usage review of 25 Dec 2026, item 9: Notes and Ideas are opened from the Library, which marks itself for both.
  assert.match(BOARD_JS, /link\("\/notes", "daily notes and Work logs"\), " and ", link\("\/ideas", "ideas"\)/);
  assert.match(BOARD_JS, /v === "notes" \|\| v === "ideas" \? "library" : v;/);
  assert.ok(BOARD_HTML.indexOf('<nav id="morenav"') > BOARD_HTML.indexOf('<div class="tools" id="tools">'), "the views are inside the More panel");
});

test("More shows at every width and its panel stays shut until opened", () => {
  assert.match(BOARD_HTML, /#more-btn\{display:inline-block\}\.tools\{display:none\}\.tools\.open\{display:flex/);
  assert.doesNotMatch(BOARD_HTML, /#more-btn\{display:none\}/);
});

test("links in the More menu move the page, mark where you are, and close the menu", () => {
  assert.match(BOARD_JS, /document\.querySelectorAll\("#nav a\[data-v\], #morenav a\[data-v\]"\)\) a\.addEventListener\("click"/);
  assert.match(BOARD_JS, /for \(const a of document\.querySelectorAll\("#nav a, #morenav a"\)\) a\.setAttribute\("aria-current"/);
  assert.match(BOARD_JS, /\$\("#more-btn"\)\.classList\.toggle\("on", !!document\.querySelector\('#morenav a\[data-v="' \+ tab \+ '"\]'\)\)/);
  assert.match(BOARD_JS, /function closeMore\(\)/);
});

test("on a phone the logo, the three views and More share one row", () => {
  assert.match(BOARD_HTML, /@media \(max-width:760px\)\{\/\* P165 one top bar on a phone \*\/\.topbar\{flex-wrap:wrap;gap:6px\}#title\{display:none\}#nav\{width:auto;flex:1 1 auto;flex-wrap:nowrap;margin-right:0\}/);
});

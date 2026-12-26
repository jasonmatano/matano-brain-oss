// P105 (card 9781baaa, backend 5 of 9fb04b4f): every ask has its own address, and card ids, ask ids and URLs in text
// are links a person can tap, not plain text.
import test from "node:test";
import assert from "node:assert/strict";
import { respond } from "../src/index.js";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { askPerson, findAsk } from "../src/asks.js";
import { BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const bot = { name: "sam via Claude", kind: "assistant" };
const as = { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com", accept: "text/html" } };
const action = { kind: "action", text: "Open the Syncro customer and tick No Email", then: "Syncro stops emailing the client.", how: "Open Syncro.\nTick No Email and save." };

test("an ask is found by its id or the start of it, and /asks/<id> is a page", async () => {
  const { d, env } = world(); seedAgents(d, ["Builder"]);
  const db = tenantDb(env.DB, "northwind");
  const c = await createCard(db, bot, { title: "Syncro cleanup", owner: "Builder", lane: "progress", action: "Ask" });
  const [a] = (await askPerson(db, bot, c.id, [action])).asks;
  assert.equal((await findAsk(db, a.id)).card_id, c.id);
  assert.equal((await findAsk(db, a.id.slice(0, 8))).id, a.id);
  await assert.rejects(() => findAsk(db, "deadbeef"), (e) => e.status === 404);
  const api = await respond(new Request("https://brain.test/api/asks/" + a.id.slice(0, 8), { headers: { ...as.headers, accept: "application/json" } }), env);
  assert.equal(api.status, 200);
  assert.equal((await api.json()).ask.card_id, c.id);
  const page = await respond(new Request("https://brain.test/asks/" + a.id, as), env);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<script src="\/board\.js"><\/script>/);
});

test("the board opens an ask's address at that ask, gives each ask a Copy link, and links card and ask ids in text", () => {
  new Function(BOARD_JS);
  assert.match(BOARD_JS, /p\.startsWith\("\/asks\/"\)/);
  assert.match(BOARD_JS, /id: "ask-" \+ x\.id/);
  assert.match(BOARD_JS, /"\/asks\/" \+ x\.id/);
  // linked() turns a full card id, "card 1a2b3c4d" and "ask 1a2b3c4d" into links.
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function linked("), BOARD_JS.indexOf("function richLine("));
  assert.match(fn, /idLinked\(/);
  const ids = BOARD_JS.slice(BOARD_JS.indexOf("function idLinked("), BOARD_JS.indexOf("function linked("));
  assert.match(ids, /ID_RE/);
  // The pattern itself works on the text sessions write.
  const src = /const ID_RE = (\/.*\/g);/.exec(BOARD_JS)[1];
  const re = new Function("return " + src)();
  const hits = [..."Card 9fb04b4f and ask 4b6863d7, and 9fb04b4f-84ea-4e42-b956-7f8f70519f3f.".matchAll(re)].map((m) => m[1] || m[3]);
  assert.deepEqual(hits, ["9fb04b4f", "4b6863d7", "9fb04b4f-84ea-4e42-b956-7f8f70519f3f"]);
});

// Card ab5ec76c (Sam, 17 Dec): "URL's should be clickable." Ask b5f76735 named northwindit.com/seocheck with no
// https:// in front, so it stayed plain text. A bare web address links too; an email, a file name or a dotted
// version number does not.
test("bare web addresses in ask text, card details and log lines are links that open in a new tab", () => {
  const src = BOARD_JS.slice(BOARD_JS.indexOf("const URL_RE"), BOARD_JS.indexOf("const PASTE_LABEL"));
  const el = (tag, props) => ({ tag, ...props });
  const link = (href, text) => ({ tag: "a", href, text });
  const linked = new Function("el", "link", "BT", src + "\nreturn linked;")(el, link, String.fromCharCode(96));
  const links = (t) => linked(t).filter((x) => typeof x === "object" && x.class === "ext").map((x) => [x.text, x.href, x.target]);
  assert.deepEqual(links("Open northwindit.com/seocheck, then run it."), [["northwindit.com/seocheck", "https://northwindit.com/seocheck", "_blank"]]);
  assert.deepEqual(links("See www.example.org and brain.northwindit.com/asks/b5f76735."), [
    ["www.example.org", "https://www.example.org", "_blank"],
    ["brain.northwindit.com/asks/b5f76735", "https://brain.northwindit.com/asks/b5f76735", "_blank"],
  ]);
  assert.deepEqual(links("Full: https://northwindit.com/seocheck?x=1."), [["https://northwindit.com/seocheck?x=1", "https://northwindit.com/seocheck?x=1", "_blank"]]);
  assert.deepEqual(links("Mail sam@northwindit.com, edit src/board.js, version 1.2.3, e.g. this."), []);
  // The text around a link is kept, word for word.
  assert.equal(linked("Open northwindit.com/seocheck now").map((x) => typeof x === "string" ? x : x.text).join(""), "Open northwindit.com/seocheck now");
});

// Role views (project b2ac6c1e): /roles/<slug> pages for lead discovery, marketing and outreach, and social media.
import test from "node:test";
import assert from "node:assert/strict";
import { respond } from "../src/index.js";
import { BOARD_JS, BOARD_HTML } from "../src/board.js";
import { world } from "./helpers/d1.mjs";

const views = () => {
  const from = BOARD_JS.indexOf("const ROLE_VIEWS = ["), to = BOARD_JS.indexOf("async function drawRole(");
  assert.ok(from > 0 && to > from, "the role view code moved");
  return new Function(BOARD_JS.slice(from, to) + "return { ROLE_VIEWS, inRole };")();
};

test("a card belongs to a role view by its role, its area, or its owner's roles, and nowhere else", () => {
  const { ROLE_VIEWS, inRole } = views();
  assert.deepEqual(ROLE_VIEWS.map((v) => v[0]), ["lead-discovery", "marketing", "social-media"]);
  const [lead, mkt, social] = ROLE_VIEWS;
  const agents = [{ name: "Host-Warmups", roles: ["Outreach and prospecting"] }, { name: "Dev2-Video", roles: ["Social media"] }, { name: "Host-CRM", roles: ["Engineer"] }];
  const card = (x) => ({ role: null, area: null, owner: null, ...x });
  assert.equal(inRole(card({ role: "Outreach and prospecting" }), lead, agents), true, "by role");
  assert.equal(inRole(card({ area: "Lead discovery" }), lead, agents), true, "by area");
  assert.equal(inRole(card({ owner: "Host-Warmups" }), lead, agents), true, "by the owner's role");
  assert.equal(inRole(card({ area: "Northwind IT funnels" }), mkt, agents), true);
  assert.equal(inRole(card({ area: "Ads and tracking" }), mkt, agents), true);
  assert.equal(inRole(card({ owner: "Dev2-Video" }), social, agents), true);
  assert.equal(inRole(card({ area: "Social media" }), social, agents), true);
  // Not by accident: an engineer's card, a "headset" or "uploads" area, or an unknown owner.
  for (const v of ROLE_VIEWS) {
    assert.equal(inRole(card({ owner: "Host-CRM", role: "Engineer", area: "Infra" }), v, agents), false, v[0]);
    assert.equal(inRole(card({ owner: "Nobody registered" }), v, agents), false, v[0]);
  }
  assert.equal(inRole(card({ area: "Uploads" }), mkt, agents), false, "ads matched inside a word");
  assert.equal(inRole(card({ area: "Uploads" }), social, agents), false);
});

test("the role views are pages of the board, linked from the nav, and only the three-part address is one", async () => {
  const { env } = world();
  const as = { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com" } };
  for (const p of ["/roles/lead-discovery", "/roles/marketing", "/roles/social-media"]) {
    const r = await respond(new Request(`https://brain.test${p}`, as), env);
    assert.equal(r.status, 200, p);
    assert.match(await r.text(), /<script src="\/board\.js"><\/script>/, p);
  }
  assert.equal((await respond(new Request("https://brain.test/roles/a/b", as), env)).status, 404);
  assert.match(BOARD_HTML, /<a href="\/roles\/lead-discovery" data-v="roles">Roles<\/a>/);
  assert.match(BOARD_JS, /if \(v === "roles"\) return drawRole\(location\.pathname\.split\("\/"\)\[2\]\);/);
  delete env.DEV_AUTH;
  const out = await respond(new Request("https://brain.test/roles/marketing"), env);
  assert.doesNotMatch(await out.text(), /board\.js/, "signed out, a role view is only the sign-in page");
});

// P126 (card 9fb04b4f, audit item 14): there were role pages for 3 hand-picked views only. Every role in the workspace's
// list now has its own page: the 3 curated views, plus one per role they do not cover, by the role's own name.
import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_JS } from "../src/board.js";

const views = () => {
  const from = BOARD_JS.indexOf("const ROLE_VIEWS ="), to = BOARD_JS.indexOf("function inRole(");
  return new Function(BOARD_JS.slice(from, to) + "return roleViews;")();
};

test("every workspace role has a page, named as the role, and the curated views stay first", () => {
  const roleViews = views();
  const all = roleViews({ roles: ["Coordinator", "Engineer", "Marketing", "Sales and CRM", "Client troubleshooting", "Social media", "Lead discovery"] });
  assert.deepEqual(all.slice(0, 3).map((v) => v[0]), ["lead-discovery", "marketing", "social-media"]);
  assert.deepEqual(all.slice(3).map((v) => [v[0], v[1]]), [["coordinator", "Coordinator"], ["engineer", "Engineer"], ["client-troubleshooting", "Client troubleshooting"]]);
  const eng = all.find((v) => v[0] === "engineer");
  assert.equal(eng[4].test("Engineer"), false, "a generated view matches by role and owner, never by area");
  assert.deepEqual(roleViews({ roles: ["Engineer", "Sales"] }).map((v) => v[0]), ["marketing", "engineer"], "a view for roles the workspace does not have");
  assert.deepEqual(roleViews(null), []);
});

test("the role page reads the workspace's roles and draws its tabs from them", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("async function drawRole("), BOARD_JS.indexOf("// Who the assistants are"));
  assert.match(fn, /const views = roleViews\(s\)/);
  assert.match(fn, /\.\.\.views\.map\(/);
});

test("Get clients is in the menu only where the workspace has a role in marketing, outreach or sales", () => {
  const wants = new Function(BOARD_JS.slice(BOARD_JS.indexOf("const GROWTH_ROLES"), BOARD_JS.indexOf("const isGrowth")) + "return wantsGrowth;")();
  assert.equal(wants({ roles: ["Engineer", "Sales"] }), true);
  assert.equal(wants({ roles: ["Engineer", "Support"] }), false);
  assert.match(BOARD_JS, /settings\(\)\.then\(\(s\) => \{ \$\("#morenav a\[data-v=clients\]"\)\.hidden = !!s\.roles\.length && !wantsGrowth\(s\); \}\)/);
});

// The version page (project afec3d3d): an upgrade can be checked from outside, and it says nothing of the board.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handle } from "../src/index.js";
import { VERSION, sourceOf } from "../src/version.js";
import { BOARD_HTML, BOARD_JS } from "../src/board.js";

const get = async (env, method = "GET") => { const r = await handle(new Request("https://brain.example/version", { method }), env); return { status: r.status, cache: r.headers.get("cache-control"), body: await r.json().catch(() => null) }; };

test("GET /version answers without signing in and without a database, with the version in package.json", async () => {
  assert.equal(VERSION, JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
  assert.deepEqual(await get({}), { status: 200, cache: "no-store", body: { version: VERSION } });
  assert.deepEqual((await get({ BUILD: "abc123", FIRST_OWNER: "sam@acme.test" })).body, { version: VERSION, build: "abc123" });
});

test("a build that is not a plain id is left out", async () => {
  for (const BUILD of ["<b>x</b>", "a b", "x".repeat(65), ""]) assert.deepEqual((await get({ BUILD })).body, { version: VERSION }, BUILD);
});

test("the license is there, and the same one everywhere", () => {
  const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
  assert.match(read("LICENSE"), /^(?:Copyright \(c\) [^\n]+\n)?\s*GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3, 19 November 2007/);
  assert.match(read("LICENSE"), /END OF TERMS AND CONDITIONS/);
  assert.equal(JSON.parse(read("package.json")).license, "AGPL-3.0-only"); assert.match(read("README.md"), /Affero General Public License, version 3\]\(LICENSE\)/);
});

test("the source link shows only for a plain https address", () => {
  assert.equal(sourceOf({ SOURCE_URL: "https://git.example/acme/brain" }), "https://git.example/acme/brain");
  for (const SOURCE_URL of [undefined, "", "http://git.example/x", "javascript:alert(1)", "https://key@git.example/x", "acme/brain"]) assert.equal(sourceOf({ SOURCE_URL }), null, String(SOURCE_URL));
  assert.match(BOARD_HTML, /<a id="source" target="_blank" rel="noopener noreferrer" hidden>/); assert.match(BOARD_JS, /if \(me\.source\)/);
  // The page switcher takes only our own pages, or a press on this link would go nowhere.
  assert.match(BOARD_JS, /querySelectorAll\("#nav a\[data-v\], #morenav a\[data-v\]"\)/); assert.doesNotMatch(BOARD_HTML, /id="source"[^>]*data-v/);
});

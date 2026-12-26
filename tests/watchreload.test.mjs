// P140 (card cd5ae5a5): the watcher re-reads watch.json on every check, so a box's edit (a new agent, a starter)
// is live on the next check without a restart. A file that cannot be read or parsed keeps the last good config.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { freshConfig } from "../scripts/brain-watch.mjs";

test("a changed watch.json is used on the next check; a broken one keeps the last good config", () => {
  const lines = [];
  const old = { agents: { "Business-Main": "projects:0.0" } };
  const now = freshConfig(() => JSON.stringify({ agents: { "Business-Main": "projects:0.0", "Dev2-Video": "dev2-video:0.0" } }), old, (l) => lines.push(l));
  assert.deepEqual(Object.keys(now.agents), ["Business-Main", "Dev2-Video"]);
  assert.equal(freshConfig(() => "{ not json", now, (l) => lines.push(l)), now);
  assert.equal(freshConfig(() => { throw new Error("ENOENT"); }, now, (l) => lines.push(l)), now);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /keeping the last good one/);
});

test("each check reads the file again", () => {
  const src = readFileSync(new URL("../scripts/brain-watch.mjs", import.meta.url), "utf8");
  assert.match(src, /config = freshConfig\(\(\) => readFileSync\(file, "utf8"\), config, console\.log\);/);
});

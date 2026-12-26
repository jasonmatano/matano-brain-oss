// P146 (card cd5ae5a5, Business-Main's finding): a box's own starter maps agent names to its tmux sessions itself, so
// a session it names may be called something else ("Business-Main" runs in tmux "projects"). The watcher starts it
// when the session in watch.json's target is not running. Without a starter, the session must still be named after
// the agent, as jdev-sessions needs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { planStarts } from "../scripts/brain-watch.mjs";

const wake = { agents: [{ agent: "Business-Main", items: [{ kind: "instruction" }] }] };
const config = { agents: { "Business-Main": "projects:0.0" } };

test("a starter's agent is started when its own target session is not running, whatever that session is called", () => {
  const startable = new Set(["Business-Main"]), mapped = new Set(["Business-Main"]);
  assert.deepEqual(planStarts(wake, config, new Map(), startable, new Set(), new Map(), 1000, mapped), [{ agent: "Business-Main", session: "projects" }]);
  // Running already: nothing to start.
  assert.deepEqual(planStarts(wake, config, new Map([["projects", {}]]), startable, new Set(), new Map(), 1000, mapped), []);
});

test("without a starter naming it, a differently named session is still not started", () => {
  assert.deepEqual(planStarts(wake, config, new Map(), new Set(["Business-Main"]), new Set(), new Map(), 1000), []);
});

test("the watcher passes the starter's names, and the reference says a starter's sessions may have their own names", () => {
  const src = readFileSync(new URL("../scripts/brain-watch.mjs", import.meta.url), "utf8");
  assert.match(src, /planStarts\(wake, config, sessions, startable, parked, STARTED, Date\.now\(\), starter \? starter\.names : new Set\(\)\)/);
  assert.match(readFileSync(new URL("../docs/reference.md", import.meta.url), "utf8"), /A starter's sessions may have their own tmux names/);
});

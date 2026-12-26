// P229 (card 4e2d12ea): the board said "Lead-Main was nudged and has not answered" for two days. Its watch.json
// target was the tmux session "main", which no longer ran on dev-two, so every nudge failed, yet the watcher still
// told the board it could reach Lead-Main. A watcher reports an agent as reachable only when the session its
// target names is running here or this box can start it. Otherwise the board lists it as a session to message by hand.
import test from "node:test";
import assert from "node:assert/strict";
import { reachableConfig, effectiveConfig, wakeUrl } from "../scripts/brain-watch.mjs";

const sent = (cfg) => new URL(wakeUrl("https://brain.test", cfg)).searchParams.get("agents").split(",").sort();

test("an agent whose tmux session is gone is not reported as reachable", () => {
  const config = { agents: { "Lead-Main": "main:0", "Business-Main": "projects:0", "Dev2-Video": "Dev2-Video:0.0" } };
  const sessions = new Map([["projects", { attached: true, activity: 1 }]]);
  const eff = effectiveConfig(config, sessions, new Set(["Dev2-Video"]));
  assert.deepEqual(sent(reachableConfig(eff, sessions, new Set(["Dev2-Video"]))), ["Business-Main", "Dev2-Video", "projects"],
    "Lead-Main's session main is not running, so the board is not told it can be nudged; a startable one still counts");
  assert.ok(eff.agents["Lead-Main"], "the config itself keeps the target, so the agent is nudged again once main runs");
});

test("once the session runs again, the agent is reachable again", () => {
  const config = { agents: { "Lead-Main": "main:0" } };
  const sessions = new Map([["main", { attached: false, activity: 1 }]]);
  assert.deepEqual(sent(reachableConfig(config, sessions, new Set())), ["Lead-Main"]);
});

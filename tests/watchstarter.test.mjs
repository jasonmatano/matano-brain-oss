// P127 (card cd5ae5a5): dev-two starts its sessions with its own script, not jdev-sessions, so the watcher could
// neither reach nor start its stopped sessions. watch.json can now name the box's own starter: an absolute command,
// its arguments with {name}, and the sessions it can start. Those sessions count as reachable and are started by name.
import test from "node:test";
import assert from "node:assert/strict";
import { readStarter, applyStarts, effectiveConfig, planStarts } from "../scripts/brain-watch.mjs";

test("a starter needs an absolute command and {name} in its arguments, and keeps only safe session names", () => {
  assert.equal(readStarter({}), null);
  assert.equal(readStarter({ starter: { command: "dev-sessions.sh", sessions: ["A"] } }), null, "a relative command is refused");
  assert.equal(readStarter({ starter: { command: "/x/dev", args: ["start"], sessions: ["A"] } }), null, "no {name}: it would start everything");
  const s = readStarter({ starter: { command: "/home/dev/.local/bin/dev-sessions.sh", sessions: ["Dev2-Funnels", "rm -rf ~;", "Dev2-Video"] } });
  assert.deepEqual([s.command, s.args, [...s.names]], ["/home/dev/.local/bin/dev-sessions.sh", ["start", "{name}"], ["Dev2-Funnels", "Dev2-Video"]]);
  assert.deepEqual(readStarter({ starter: { command: "/x/dev", args: ["up", "--only", "{name}"], sessions: ["A"] } }).args, ["up", "--only", "{name}"]);
});

test("a starter's sessions are reachable and started with the starter, by name, without a shell", async () => {
  const starter = readStarter({ starter: { command: "/x/dev", args: ["up", "{name}"], sessions: ["Dev2-Video"] } });
  const startable = new Set(starter.names);
  const config = effectiveConfig({ agents: {} }, new Map(), startable);
  assert.equal(config.agents["Dev2-Video"], "Dev2-Video:0.0");
  const wake = { agents: [{ agent: "Dev2-Video", items: [{ kind: "assigned" }] }] };
  const list = planStarts(wake, config, new Map(), startable, new Set(), new Map(), 1000);
  const calls = [], log = [];
  await applyStarts(list, { run: async (cmd, args) => { calls.push([cmd, ...args]); return ""; }, tool: "/j", canStart: false, starter, recent: new Map(), log: (l) => log.push(l), now: 1000 });
  assert.deepEqual(calls, [["/x/dev", "up", "Dev2-Video"]]);
  assert.match(log[0], /started Dev2-Video/);
});

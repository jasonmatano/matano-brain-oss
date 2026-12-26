// P107: sessions that run in a terminal never sit on the "message it yourself" list. Sam, 3 Dec: "the ones that
// aren't [terminal based] need manual intervention, but the ones that are should be more automated." The watcher
// finds them itself: a tmux session named after an agent is reachable, and a session jdev-sessions knows how to
// start is started when the board has news for it.
import test from "node:test";
import assert from "node:assert/strict";
import { readStartable, effectiveConfig, planStarts, applyStarts, wakeUrl, START_COOLDOWN_MINUTES } from "../scripts/brain-watch.mjs";

const conf = "# name|dir|cmd\nHost-Digital|/home/dev/projects/northwinddigital|claude\nHost-Video | /home/dev/projects/video | claude\nbad;name|/x|y\n";
const tsv = "Host-Warmups\t/home/dev/projects/warmups\tabc-123\nHost-OpenSearch\t/home/dev/projects/openseo\t-\n";

test("the sessions this box can start come from sessions.conf and the last snapshot, safe names only", () => {
  const s = readStartable(() => conf, () => tsv);
  assert.deepEqual([...s].sort(), ["Host-Digital", "Host-OpenSearch", "Host-Video", "Host-Warmups"]);
  assert.deepEqual([...readStartable(() => { throw new Error("no file"); }, () => "")], []);
});

test("an agent in a running tmux session of its own name, or one this box can start, is reachable without watch.json", () => {
  const config = { agents: { "Host-CRM": "projects:1" } };
  const sessions = new Map([["Host-Gallery", { attached: false, activity: 1 }], ["projects", { attached: true, activity: 1 }]]);
  const eff = effectiveConfig(config, sessions, new Set(["Host-Digital"]));
  assert.equal(eff.agents["Host-CRM"], "projects:1", "a configured target is kept as it is");
  assert.equal(eff.agents["Host-Gallery"], "Host-Gallery:0.0");
  assert.equal(eff.agents["Host-Digital"], "Host-Digital:0.0");
  assert.equal(config.agents["Host-Digital"], undefined, "the config itself is not changed");
  // The board is told about all of them, so it stops listing them as chats Sam must message.
  const sent = new URL(wakeUrl("https://brain.test", eff)).searchParams.get("agents").split(",").sort();
  assert.deepEqual(sent, ["Host-CRM", "Host-Digital", "Host-Gallery", "projects"]);
});

test("a stopped session with news is started once, not a configured pane, not a running one, and not again within the cooldown", () => {
  const wake = { agents: [{ agent: "Host-Digital", items: [{ kind: "assigned" }] }, { agent: "Host-Warmups", items: [{ kind: "reply" }] }, { agent: "Host-CRM", items: [{ kind: "reply" }] }, { agent: "Claude Duet coordinator", items: [{ kind: "reply" }] }, { agent: "Host-Video", items: [{ kind: "ready_for_you" }] }] };
  const startable = new Set(["Host-Digital", "Host-Warmups", "Host-Video", "Host-CRM"]);
  const sessions = new Map([["Host-Warmups", { attached: false, activity: 1 }]]);
  const cfg = effectiveConfig({ agents: { "Host-CRM": "projects:1" } }, sessions, startable);
  const now = Date.now(), recent = new Map();
  const starts = planStarts(wake, cfg, sessions, startable, new Set(), recent, now);
  // Warmups is running; CRM lives in a shared pane, not its own session; Duet is not on this box; Video has no news.
  assert.deepEqual(starts.map((s) => s.agent), ["Host-Digital"]);
  recent.set("Host-Digital", now - 5 * 60000);
  assert.deepEqual(planStarts(wake, cfg, sessions, startable, new Set(), recent, now), [], "within the cooldown");
  recent.set("Host-Digital", now - (START_COOLDOWN_MINUTES + 1) * 60000);
  assert.equal(planStarts(wake, cfg, sessions, startable, new Set(), recent, now).length, 1);
  // A parked session is the spin code's to wake, not this.
  assert.deepEqual(planStarts(wake, cfg, sessions, startable, new Set(["Host-Digital"]), new Map(), now), []);
});

test("starting runs `jdev-sessions start NAME` only when this box's jdev-sessions can start one session by name", async () => {
  const calls = [], log = [];
  const run = async (cmd, args) => { calls.push([cmd, ...args]); return ""; };
  const recent = new Map();
  await applyStarts([{ agent: "Host-Digital", session: "Host-Digital" }], { run, tool: "/j", canStart: true, recent, log: (l) => log.push(l), now: 1000 });
  assert.deepEqual(calls, [["/j", "start", "Host-Digital"]]);
  assert.equal(recent.get("Host-Digital"), 1000);
  assert.match(log[0], /started Host-Digital/);
  calls.length = 0;
  // An old jdev-sessions ignores NAME and starts every session, so it is never called then.
  await applyStarts([{ agent: "Host-Digital", session: "Host-Digital" }], { run, tool: "/j", canStart: false, recent: new Map(), log: (l) => log.push(l), now: 1000 });
  assert.deepEqual(calls, []);
});

// P179 (card 1535a41c, Business-Main's test on dev-two, 5 Dec 05:58Z): after the watcher starts a stopped session,
// its nudge was typed in the same check, two seconds before Claude was ready, so the Enter was lost and the line sat
// unsent. A session the watcher starts in a check is not nudged in that check, and nothing is recorded as sent, so the
// next check (Claude is up by then) delivers the line without waiting out the repeat hold.
import test from "node:test";
import assert from "node:assert/strict";
import { applyStarts, readyToNudge } from "../scripts/brain-watch.mjs";

test("applyStarts returns the agents it started, and only those", async () => {
  const run = async (cmd, args) => { if (args.includes("Broken")) throw new Error("no such session"); return ""; };
  const starter = { command: "/home/dev/.local/bin/brain-start", args: ["{name}"], names: new Set(["Dev2-Video", "Broken"]) };
  const started = await applyStarts([{ agent: "Dev2-Video", session: "Dev2-Video" }, { agent: "Broken", session: "Broken" }, { agent: "Host-Web", session: "Host-Web" }],
    { run, host: "/j", canStart: false, starter, recent: new Map(), log: () => {}, now: 1000 });
  assert.deepEqual([...started], ["Dev2-Video"]);
  assert.deepEqual([...await applyStarts([], { run, host: "/j", canStart: true, recent: new Map(), log: () => {} })], []);
});

test("a session started in this check, or parked, is not nudged in this check; everyone else is", () => {
  const send = [{ agent: "Dev2-Video", target: "Dev2-Video" }, { agent: "Host-Web", target: "Host-Web" }, { agent: "Parked", target: "Parked" }];
  assert.deepEqual(readyToNudge(send, new Set(["Parked"]), new Set(["Dev2-Video"])).map((x) => x.agent), ["Host-Web"]);
  assert.deepEqual(readyToNudge(send, new Set(), new Set()).map((x) => x.agent), ["Dev2-Video", "Host-Web", "Parked"]);
});

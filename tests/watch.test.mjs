// The watcher: who the board says has something new, and what is typed into a
// session's terminal about it. What is typed is never something a card's
// author wrote.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { respond } from "../src/index.js";
import { createCard, addNote } from "../src/cards.js";
import { putAgent, checkIn, wakeList } from "../src/work.js";
import { wakeUrl, updated, RESTART_CODE, nudge, plan, deliver, ENTER_GAP_MS, sayOnce, planSpin, applySpin, readParked, parseSessions, spinMode, readTool, SPIN_IDLE_MINUTES, onlyShell, tell } from "../scripts/brain-watch.mjs";
import { world } from "./helpers/d1.mjs";

const fresh = () => { const { d, env } = world(); return { d, env, db: tenantDb(env.DB, "northwind"), other: tenantDb(env.DB, "acme") }; };
const person = { name: "sam", kind: "person" }, bot = { name: "sam via Claude", kind: "assistant" };

test("the board lists an agent when a person replies on its card or assigns it one, until it checks in", async () => {
  const { d, db, other, env } = fresh();
  await putAgent(db, person, { name: "Host-CRM", provider: "claude", roles: ["Engineer"] });
  await putAgent(db, person, { name: "Codex", provider: "codex", roles: ["Marketing"] });
  const mine = await createCard(db, { name: "Host-CRM", kind: "assistant" }, { title: "Price guide", lane: "progress", owner: "Host-CRM", action: "Plan" });
  const nobody = await createCard(db, person, { title: "Loose end" });
  assert.deepEqual(await wakeList(db), { agents: [], unrouted: { count: 0, latest: "" } });
  await addNote(db, person, mine.id, "rm -rf / ; AUD is abc123", { kind: "instruction" });
  await addNote(db, person, nobody.id, "Who has this?", { kind: "instruction" });
  await createCard(db, person, { title: "Write the ad", lane: "progress", owner: "Codex" });
  const w = await wakeList(db);
  assert.deepEqual(w.agents.map((a) => [a.agent, a.items.map((i) => i.kind)]), [["Host-CRM", ["reply"]], ["Codex", ["assigned"]]]);
  assert.equal(w.unrouted.count, 1);
  assert.doesNotMatch(JSON.stringify(w), /rm -rf|abc123|Who has this|Price guide/, "card text or titles were handed to the watcher");
  assert.deepEqual(await wakeList(other), { agents: [], unrouted: { count: 0, latest: "" } }, "one workspace's news reached another");
  // Checking in clears an agent's list, even before it has answered.
  d.prepare("UPDATE card_log SET at = '2026-11-01 09:00:00'").run();
  d.prepare("UPDATE cards SET updated_at = '2026-11-01 09:00:00'").run();
  await checkIn(db, bot, "Host-CRM");
  assert.deepEqual((await wakeList(db)).agents.map((a) => a.agent), ["Codex"]);
  // Over HTTP it is readable with a cards-scope caller. The poll is stamped with the agents it reaches, and it writes no event.
  // (The once-a-day dormant sweep is recorded when a poll claims it; it ran a minute ago here, so this poll is not due.)
  d.prepare("INSERT INTO settings (tenant_id, key, value_json) VALUES ('northwind', 'dormant_sweep', json_quote(datetime('now', '-1 minutes')))").run();
  const events = d.prepare("SELECT COUNT(*) AS n FROM events").get().n;
  const r = await respond(new Request("https://brain.test/api/wake?agents=Host-CRM,Codex&instance=host:1", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "watcher", "x-brain-role": "assistant" } }), env);
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).agents.map((a) => a.agent), ["Codex"]);
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM events").get().n, events);
  const status = await (await respond(new Request("https://brain.test/api/watch", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam", "x-brain-role": "owner" } }), env)).json();
  assert.equal(status.state, "ok");
  assert.deepEqual(status.watchers[0].agents, ["Codex", "Host-CRM"]);
  assert.deepEqual(status.unreachable, []);
  assert.equal(wakeUrl("https://brain.test/", { agents: { "Host-CRM": "projects:1", "bad;name": "x" } }), "https://brain.test/api/wake?agents=Host-CRM");
});

test("what is typed into a terminal is one fixed line, and a name or target with other characters is never typed", () => {
  assert.equal(nudge("Host-CRM", 2), "Brain: 2 new items for Host-CRM. Call check_in as Host-CRM now and handle what it returns.");
  assert.equal(nudge("Codex", 1), "Brain: 1 new item for Codex. Call check_in as Codex now and handle what it returns.");
  for (const bad of ["x; rm -rf /", "a\nb", "$(reboot)", "`id`", "a|b", "", " lead", "x".repeat(61), "a'b", 'a"b', "a&&b"]) assert.throws(() => nudge(bad, 1), /not a safe agent name/, JSON.stringify(bad));
  const wake = { agents: [{ agent: "Host-CRM", items: [{}, {}], latest: "2026-11-10 10:00:00" }, { agent: "x; rm -rf /", items: [{}], latest: "t" }, { agent: "Codex", items: [{}], latest: "t" }, { agent: "Nobody", items: [{}], latest: "t" }], unrouted: { count: 3, latest: "2026-11-10 09:00:00" } };
  const config = { default: "Host-Main", agents: { "Host-CRM": "projects:1", "x; rm -rf /": "projects:2", Codex: "projects:3; reboot", "Host-Main": "projects:0" } };
  const { send, skipped } = plan(wake, config, new Map());
  assert.deepEqual(send.map((s) => [s.agent, s.target]), [["Host-CRM", "projects:1"], ["Host-Main", "projects:0"]]);
  assert.match(send[1].line, /^Brain: 3 new items for Host-Main\./);
  assert.equal(skipped.length, 3);
  assert.ok(send.every((s) => !/[;|&$`\n'"]/.test(s.line + s.target)));
});

test("the same news is typed once, again only after the repeat time, and at once when something newer arrives", () => {
  const config = { repeat_minutes: 20, agents: { A: "s:1" } };
  const wake = (latest) => ({ agents: [{ agent: "A", items: [{}], latest }], unrouted: { count: 0, latest: "" } });
  const sent = new Map(), t0 = 1_000_000;
  assert.equal(plan(wake("t1"), config, sent, t0).send.length, 1);
  sent.set("A", { latest: "t1", at: t0 });
  assert.equal(plan(wake("t1"), config, sent, t0 + 60_000).send.length, 0, "the same news was typed twice");
  assert.equal(plan(wake("t2"), config, sent, t0 + 60_000).send.length, 1, "newer news waited for the repeat time");
  assert.equal(plan(wake("t1"), config, sent, t0 + 21 * 60_000).send.length, 1, "an agent that never checked in was not reminded");
});

// P182 (card 1535a41c, Business-Main 06:20Z): text and Enter sent back to back read as a paste on a session that just
// started, and the Enter was lost. So: the text, a pause, Enter, a pause, and Enter once more. An Enter on an empty
// prompt does nothing, so the second one is safe on a session that took the first.
test("delivery runs tmux without a shell: the line is one literal argument, a pause, Enter, a pause, Enter again", async () => {
  const calls = [];
  await deliver(async (cmd, args) => { calls.push([cmd, args]); }, { target: "projects:1", line: nudge("Host-CRM", 1) }, async (ms) => { calls.push(["wait", ms]); });
  assert.deepEqual(calls, [
    ["tmux", ["send-keys", "-t", "projects:1", "-l", "Brain: 1 new item for Host-CRM. Call check_in as Host-CRM now and handle what it returns."]],
    ["wait", ENTER_GAP_MS],
    ["tmux", ["send-keys", "-t", "projects:1", "Enter"]],
    ["wait", ENTER_GAP_MS * 2],
    ["tmux", ["send-keys", "-t", "projects:1", "Enter"]],
  ]);
  assert.ok(ENTER_GAP_MS >= 300 && ENTER_GAP_MS <= 1000, "the pause is not a few hundred milliseconds");
  const src = (await import("node:fs")).readFileSync(new URL("../scripts/brain-watch.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\bexec\(|execSync|spawn\(|shell:\s*true/, "the watcher can run a shell");
});

// A window whose assistant exited is a shell prompt: the line would be lost there and count as told.
const box = (ps, pane = "100") => { const calls = []; return { calls, run: async (cmd, args) => { if (cmd === "ps") { if (!ps) throw new Error("no ps"); return ps; } if (args[0] === "display-message") return pane + "\n"; calls.push(args); return ""; } }; };
test("a line is typed only where more than a shell is running, and a lost assistant is said once", async () => {
  const other = "  1 0 systemd\n  7 1 claude\n", item = { agent: "Main", target: "main:0", line: nudge("Main", 1) };
  for (const [ps, shell] of [["100 1 bash\n", true], ["100 1 -bash\n", true], ["100 1 /bin/zsh\n101 100 bash\n", true], ["100 1 bash\n102 101 claude\n101 100 sh\n", false], ["100 1 claude\n103 100 bash\n", false], ["100 1 tmux: client\n", false], ["", false], [null, false]]) {
    assert.equal(await onlyShell(box(ps === null ? null : other + ps).run, "main:0"), shell, String(ps));
  }
  await assert.rejects(onlyShell(box(other, "").run, "main:0"), /no such pane/);
  const lines = [], gone = new Set(), go = (b) => tell(b.run, item, gone, (l) => lines.push(l), async () => {}), dead = box("100 1 bash\n"), live = box("100 1 bash\n101 100 claude\n");
  assert.equal(await go(dead), false); assert.equal(await go(dead), false); assert.deepEqual(dead.calls, []); assert.equal(lines.length, 1); assert.match(lines[0], /Main at main:0.*exited/);
  assert.equal(await go(live), true); assert.equal(live.calls.length, 3); assert.equal(await go(dead), false); assert.equal(lines.length, 2);
  const src = (await import("node:fs")).readFileSync(new URL("../scripts/brain-watch.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /"(args|command|cmd)=|pid=,ppid=,(args|command|cmd)/, "it reads other programs' arguments, which can hold secrets"); assert.match(src, /await tell\(runFile, item, GONE, log\)/);
});

test("an agent skipped on every check is reported once", () => {
  const lines = [], seen = new Set(), log = (l) => lines.push(l);
  assert.equal(sayOnce("skipped Host-Main", log, seen), true);
  assert.equal(sayOnce("skipped Host-Main", log, seen), false);
  assert.equal(sayOnce("skipped Host-Digital", log, seen), true);
  assert.deepEqual(lines, ["skipped Host-Main", "skipped Host-Digital"]);
});

test("the watcher names its copy, and exits for a restart only when a pull changed its own code", async () => {
  assert.equal(wakeUrl("https://brain.test", { agents: { "Host-CRM": "projects:1" } }, "host:4242"), "https://brain.test/api/wake?agents=Host-CRM&instance=host%3A4242");
  assert.equal(wakeUrl("https://brain.test", {}, "bad host;rm"), "https://brain.test/api/wake", "an unsafe instance is not sent");
  const { createHash } = await import("node:crypto");
  const v1 = Buffer.from("code v1"), startHash = createHash("sha256").update(v1).digest("hex");
  let file = v1;
  assert.deepEqual(await updated({ pull: async () => {}, read: () => file, startHash }), { changed: false, error: null });
  file = Buffer.from("code v2");
  assert.deepEqual(await updated({ pull: async () => {}, read: () => file, startHash }), { changed: true, error: null });
  assert.deepEqual(await updated({ pull: async () => { throw new Error("offline"); }, read: () => file, startHash }), { changed: false, error: "offline" });
  assert.equal(RESTART_CODE, 75);
  const sh = (await import("node:fs")).readFileSync(new URL("../scripts/brain-watch.sh", import.meta.url), "utf8");
  assert.match(sh, /git -C "\$DIR" pull --ff-only/);
  assert.match(sh, /while true; do/);
});

test("two copies of the watcher on one token show as two, and an old copy beside a current one is named", async () => {
  const { d, env } = world();
  const db = tenantDb(env.DB, "northwind");
  const { notePoll, watchStatus } = await import("../src/watch.js");
  await notePoll(db, "tok1", "Host-CRM", "host:100");
  await notePoll(db, "tok1", null, null);
  const s = await watchStatus(db);
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM watchers").get().n, 2);
  assert.equal(s.knows_reach, true, "the old copy does not erase what the current one reported");
  assert.deepEqual(s.old_copies, ["tok1"]);
  // The old copy stops: after a few minutes only the current one is live and nothing is flagged.
  d.prepare("UPDATE watchers SET last_poll_at = datetime('now', '-10 minutes') WHERE name = 'tok1'").run();
  assert.deepEqual((await watchStatus(db)).old_copies, []);
});

test("a watcher that does not name its copy is refused its news, but the board still says it runs", async () => {
  const { d, env } = world();
  const db = tenantDb(env.DB, "northwind");
  await putAgent(db, "sam", { name: "Host-CRM", provider: "claude" });
  const head = { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "watcher", "x-brain-role": "assistant" } };
  const current = await respond(new Request("https://brain.test/api/wake?agents=Host-CRM&instance=host:1", head), env);
  assert.equal(current.status, 200, "the current watcher was refused");
  const old = await respond(new Request("https://brain.test/api/wake", head), env);
  assert.equal(old.status, 426, "an old watcher still got the news, so sessions are nudged twice");
  assert.equal("agents" in (await old.json()), false, "the refusal carried the wake list");
  const status = await (await respond(new Request("https://brain.test/api/watch", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam", "x-brain-role": "owner" } }), env)).json();
  assert.deepEqual(status.old_copies, ["watcher"], "the refused copy vanished from the board while still running");
});

test("cards a chat session has let sit for an hour reach the person as one ask with the message to paste; never twice, never for a watched session", async () => {
  const { askAboutChatCards } = await import("../src/watch.js");
  const { listAsks } = await import("../src/asks.js");
  const { d, env } = world();
  const db = tenantDb(env.DB, "northwind");
  const bot = { name: "sam via Codex", kind: "assistant" };
  for (const [name, provider] of [["Host-Funnels", "claude"], ["Codex Ads", "codex"]]) await putAgent(db, { name: "sam", kind: "person" }, { name, provider });
  // The watcher reaches Host-Funnels only; Codex Ads is a chat.
  await respond(new Request("https://brain.test/api/wake?agents=Host-Funnels&instance=host:1", { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "watcher", "x-brain-role": "assistant" } }), env);
  d.prepare("INSERT INTO members (tenant_id, email, name, role) VALUES ('northwind', 'sam@example.com', 'Sam', 'owner')").run();
  const stuck = await createCard(db, bot, { title: "4. Tracking and consent", lane: "progress", owner: "Codex Ads", action: "Provision the test destinations", priority: "high" });
  const other = await createCard(db, bot, { title: "Restaurant plan", lane: "progress", owner: "Codex Ads", action: "Review the drafts before seeking approval for any posting" });
  const blocked = await createCard(db, bot, { title: "Waits on funnels", lane: "progress", owner: "Codex Ads", action: "Review", waiting: "fresh card" });
  const watched = await createCard(db, bot, { title: "Engine", lane: "progress", owner: "Host-Funnels", action: "Build" });
  const live = await createCard(db, bot, { title: "Funnels build", lane: "progress", owner: "Host-Funnels", action: "Build it" });
  d.prepare("UPDATE cards SET waiting = ? WHERE id = ?").run("Waiting on " + live.id.slice(0, 8), blocked.id);
  // Everything sat for two hours, except the live card the third one waits on; Codex last checked in two hours ago.
  d.prepare("UPDATE cards SET updated_at = datetime('now', '-2 hours') WHERE id <> ?").run(live.id);
  d.prepare("UPDATE card_log SET at = datetime('now', '-2 hours')").run();
  d.prepare("UPDATE agents SET last_seen_at = datetime('now', '-2 hours')").run();
  const filed = await askAboutChatCards(db);
  assert.deepEqual(filed.map((f) => [f.agent, f.card_id, f.cards]), [["Codex Ads", stuck.id, 2]], "the ask is not one per chat session on its most urgent idle card");
  const [ask] = await listAsks(db);
  assert.match(ask.text, /^Message Codex Ads: 2 cards it holds have not moved for over an hour/);
  assert.match(ask.how, /Paste: Check in on the Brain as "Codex Ads" and move these cards now: 4\. Tracking and consent \(\w{8}\); Restaurant plan \(\w{8}\)\./);
  assert.doesNotMatch(ask.how, /Waits on funnels|Engine/, "a card waiting on a live card, or held by a watched session, was included");
  assert.match(ask.how, new RegExp(other.id.slice(0, 8) + " says it waits on my approval: put each item to me now with ask_person \\(kind approval, the full text in how\\)"), "the paste does not tell the session to turn its drafts into asks");
  assert.deepEqual(await askAboutChatCards(db), [], "a second ask was filed while the first is open");
  assert.equal(watched.owner, "Host-Funnels");
});

test("the watcher says so, every time it starts, when its folder is on a branch other than main", async () => {
  // On 13 Nov the Host clone was on an old P8 branch, so the watcher pulled that branch and ran old code for days.
  const { mkdtempSync, mkdirSync, copyFileSync, writeFileSync } = await import("node:fs");
  const { execFileSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const run = (branch) => {
    const dir = mkdtempSync(join(tmpdir(), "watch-"));
    mkdirSync(join(dir, "scripts"));
    copyFileSync(new URL("../scripts/brain-watch.sh", import.meta.url), join(dir, "scripts", "brain-watch.sh"));
    writeFileSync(join(dir, "scripts", "brain-watch.mjs"), "process.exit(2);\n");
    const git = (...a) => execFileSync("git", ["-C", dir, ...a], { stdio: "pipe" });
    git("init", "-q", "-b", branch); git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x");
    try { execFileSync("sh", [join(dir, "scripts", "brain-watch.sh")], { stdio: "pipe" }); return ""; } catch (e) { return String(e.stdout) + String(e.stderr); }
  };
  assert.match(run("p8/card-readable"), /brain-watch: this folder is on p8\/card-readable, not main, so it runs that branch's code\. Switch it: git -C .+ switch main/);
  assert.doesNotMatch(run("main"), /not main/);
});

// ---- spinning sessions down and up (approved 18 Nov 2026)

const spinConfig = (spin, extra = {}) => ({ spin, always_on: ["Host-Main", "Host-CRM"], agents: { "Host-Main": "Host-Main:0.0", "Host-CRM": "Host-CRM:0.0", "Host-Video": "Host-Video:0.0", "Host-Web": "Host-Web:0.0", "Host-Glass": "Host-Glass:0.0", Shared: "projects:1" }, ...extra });
const NOW = Date.parse("2026-11-18T12:00:00Z");
const idle = (minutes = 120, attached = false) => ({ attached, activity: Math.floor((NOW - minutes * 60000) / 1000) });
const allRunning = () => new Map(["Host-Main", "Host-CRM", "Host-Video", "Host-Web", "Host-Glass", "projects"].map((n) => [n, idle()]));
const item = (kind) => ({ kind, card_id: "c1", at: "2026-11-18 11:00:00" });

test("spin is off unless watch.json says dry or on, and off plans nothing", () => {
  assert.deepEqual([spinMode({}), spinMode({ spin: "yes" }), spinMode({ spin: "dry" }), spinMode({ spin: "on" })], ["off", "off", "dry", "on"]);
  const wake = { agents: [], dormant: ["Host-Video"] };
  const p = planSpin(wake, { agents: spinConfig("on").agents }, allRunning(), new Set(), NOW);
  assert.deepEqual([p.mode, p.park, p.wake, p.unpark], ["off", [], [], []]);
});

test("a dormant agent's own idle session is parked; always_on, news, a shared target, someone attached or recent use keep it up", () => {
  const sessions = allRunning();
  sessions.set("Host-Web", idle(SPIN_IDLE_MINUTES - 5));
  sessions.set("Host-Glass", idle(500, true));
  const wake = { agents: [], dormant: ["Host-Main", "Host-CRM", "Host-Video", "Host-Web", "Host-Glass", "Shared", "Elsewhere"] };
  const p = planSpin(wake, spinConfig("on"), sessions, new Set(), NOW);
  assert.deepEqual(p.park, [{ agent: "Host-Video", session: "Host-Video" }], "only the dormant, idle, unattached, own-session agent is parked");
  assert.ok(p.skipped.some((s) => /^Shared: its tmux target is not a session of its own name/.test(s)), "a shared session (projects:1) could be closed");
  assert.ok(p.skipped.some((s) => /^Host-Glass: someone is attached/.test(s)));
  // With no list nobody said what must stay up, so nothing is closed, and the log says why.
  const none = planSpin(wake, spinConfig("on", { always_on: undefined }), allRunning(), new Set(), NOW);
  assert.deepEqual(none.park, [], "a session was closed on a box whose watch.json has no always_on");
  assert.ok(none.skipped.some((s) => /no "always_on" list/.test(s)));
  const q = planSpin(wake, spinConfig("on", { always_on: ["Host-Video"] }), allRunning(), new Set(), NOW);
  assert.deepEqual(q.park.map((x) => x.agent).sort(), ["Host-CRM", "Host-Glass", "Host-Main", "Host-Web"]);
  // Already closed: nothing to do.
  const gone = allRunning(); gone.delete("Host-Video");
  assert.ok(!planSpin(wake, spinConfig("on"), gone, new Set(), NOW).park.some((x) => x.agent === "Host-Video"), "a session already closed was planned to close again");
});

test("an agent holding a card, or with anything else new for it, is never parked; work any idle agent could take does not count", () => {
  for (const kind of ["assigned", "unclaimed", "work_stuck", "release_stuck", "reply", "unasked"]) {
    const wake = { agents: [{ agent: "Host-Video", items: [item(kind)], latest: "x" }], dormant: ["Host-Video"] };
    assert.deepEqual(planSpin(wake, spinConfig("on"), allRunning(), new Set(), NOW).park, [], `parked an agent with a ${kind} item`);
  }
  const wake = { agents: [{ agent: "Host-Video", items: [item("ready_for_you")], latest: "x" }], dormant: ["Host-Video"] };
  assert.deepEqual(planSpin(wake, spinConfig("on"), allRunning(), new Set(), NOW).park.map((x) => x.agent), ["Host-Video"]);
});

test("a parked agent is woken when the board has news for it, and taken off the list if it is running anyway", () => {
  const running = allRunning(); running.delete("Host-Video"); running.delete("Host-Web");
  const parked = new Set(["Host-Video", "Host-Web", "Host-Glass"]);
  const wake = { agents: [{ agent: "Host-Video", items: [item("assigned")], latest: "x" }, { agent: "Host-Web", items: [item("ready_for_you")], latest: "y" }], dormant: [] };
  const p = planSpin(wake, spinConfig("on"), running, parked, NOW);
  assert.deepEqual(p.wake, [{ agent: "Host-Video", session: "Host-Video" }], "woke one with no news, or missed one with news");
  assert.deepEqual(p.unpark, [{ agent: "Host-Glass", session: "Host-Glass" }]);
  assert.deepEqual(p.park, []);
  // Made always_on while parked: woken with no news.
  assert.deepEqual(planSpin({ agents: [], dormant: [] }, spinConfig("on", { always_on: ["Host-Web"] }), running, parked, NOW).wake.map((x) => x.agent), ["Host-Web"]);
});

function fakeHost({ hasSessionAfter = 0, fail = null } = {}) {
  const calls = [], saved = [], logs = [];
  let checks = 0;
  const run = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (fail && args.includes(fail)) throw new Error(`${fail} failed`);
    if (args[0] === "has-session" && checks++ < hasSessionAfter) throw new Error("no session");
    return "";
  };
  return { calls, saved, logs, deps: { run, tool: "/home/j/.local/bin/jdev-sessions", save: (t) => saved.push(t), sleep: async () => {}, log: (l) => logs.push(l), waitSeconds: 6 } };
}

test("dry run says what it would do and runs nothing, writes nothing", async () => {
  const p = { mode: "dry", park: [{ agent: "Host-Video", session: "Host-Video" }], wake: [{ agent: "Host-Web", session: "Host-Web" }], unpark: [{ agent: "Host-Glass", session: "Host-Glass" }], skipped: [] };
  const h = fakeHost(), parked = new Set(["Host-Web", "Host-Glass"]);
  assert.deepEqual(await applySpin(p, { ...h.deps, parked }), []);
  assert.deepEqual([h.calls, h.saved], [[], []], "a dry run ran a command or wrote the parked file");
  assert.deepEqual([...parked], ["Host-Web", "Host-Glass"]);
  assert.deepEqual(h.logs, ["spin dry: would park Host-Video (close tmux session Host-Video)", "spin dry: would wake Host-Web (jdev-sessions start Host-Web)"]);
  const off = fakeHost();
  await applySpin({ ...p, mode: "off" }, { ...off.deps, parked: new Set() });
  assert.deepEqual([off.calls, off.saved, off.logs], [[], [], []]);
});

test("parking snapshots, writes the name down before closing the session, and closes it by exact name without a shell", async () => {
  const h = fakeHost(), parked = new Set(["Host-Glass"]);
  const order = [];
  const deps = { ...h.deps, run: async (c, a) => { order.push(a[0]); return h.deps.run(c, a); }, save: (t) => { order.push("save"); h.saved.push(t); } };
  await applySpin({ mode: "on", park: [{ agent: "Host-Video", session: "Host-Video" }], wake: [], unpark: [], skipped: [] }, { ...deps, parked });
  assert.deepEqual(h.calls, [["/home/j/.local/bin/jdev-sessions", "snapshot"], ["tmux", "kill-session", "-t", "=Host-Video"]]);
  assert.deepEqual(order, ["snapshot", "save", "kill-session"], "the session was closed before it was written down as parked");
  assert.equal(h.saved.at(-1), "Host-Glass\nHost-Video\n");
});

test("waking starts that one session, waits for it, takes it off the list and hands it back to be nudged", async () => {
  const h = fakeHost({ hasSessionAfter: 2 }), parked = new Set(["Host-Video", "Host-Web"]);
  const woke = await applySpin({ mode: "on", park: [], wake: [{ agent: "Host-Video", session: "Host-Video" }], unpark: [], skipped: [] }, { ...h.deps, parked });
  assert.deepEqual(woke, ["Host-Video"]);
  assert.deepEqual(h.calls[0], ["/home/j/.local/bin/jdev-sessions", "start", "Host-Video"]);
  assert.deepEqual(h.calls.slice(1).map((c) => c.join(" ")), Array(3).fill("tmux has-session -t =Host-Video"));
  assert.deepEqual([...parked], ["Host-Web"]);
  assert.equal(h.saved.at(-1), "Host-Web\n");
  // A session that never appears stays parked, and nobody is nudged.
  const slow = fakeHost({ hasSessionAfter: 99 }), p2 = new Set(["Host-Video"]);
  assert.deepEqual(await applySpin({ mode: "on", park: [], wake: [{ agent: "Host-Video", session: "Host-Video" }], unpark: [], skipped: [] }, { ...slow.deps, parked: p2 }), []);
  assert.deepEqual([...p2], ["Host-Video"]);
  assert.match(slow.logs.at(-1), /did not appear within 6s; still parked/);
});

test("the sessions tool comes from watch.json; a box set up before that setting keeps the one it has; any other box runs nothing", () => {
  const none = () => { throw new Error("no file"); };
  const t = readTool({ sessions_tool: { command: "/opt/s", sessions: "/etc/s.conf", snapshot: "/var/s.tsv", parked: "/var/parked" } }, "/home/a", none);
  assert.deepEqual(t, { command: "/opt/s", sessions: "/etc/s.conf", snapshot: "/var/s.tsv", parked: "/var/parked", canStart: true, canPark: true });
  // No parked file: it may start sessions, never close one. A relative path is not a path.
  const some = readTool({ sessions_tool: { command: "/opt/s", parked: "parked.txt" } }, "/home/a", none);
  assert.deepEqual([some.canStart, some.canPark, some.parked], [true, false, null]);
  for (const bad of [null, "x", {}, { command: "s" }, { command: "./s" }]) assert.equal(readTool({ sessions_tool: bad }, "/home/a", none), null, JSON.stringify(bad));
  const old = (code) => { const x = readTool({}, "/home/a", (p) => { assert.equal(p, "/home/a/.local/bin/jdev-sessions"); return code; }); return [x.canStart, x.canPark]; };
  assert.deepEqual([old("start_one parked.txt"), old("start_one"), old("start everything")], [[true, true], [true, false], [false, false]]);
  assert.equal(readTool({}, "/home/a", () => "start_one parked.txt").parked, "/home/a/.local/state/jdev/parked.txt");
  const bare = readTool({}, "/home/a", none);
  assert.deepEqual([bare.canStart, bare.canPark], [false, false], "a box with no such script would run one");
});

test("the parked file and tmux's session list are read strictly: unsafe names are ignored", () => {
  assert.deepEqual([...readParked(() => "Host-Video\n\n; rm -rf ~\nHost-Web  \n")], ["Host-Video", "Host-Web"]);
  assert.deepEqual([...readParked(() => { throw new Error("ENOENT"); })], []);
  const m = parseSessions("Host-CRM\t1\t1795000000\nHost-Video\t0\t1794990000\n$(x)\t0\t1\n");
  assert.deepEqual([...m.entries()], [["Host-CRM", { attached: true, activity: 1795000000 }], ["Host-Video", { attached: false, activity: 1794990000 }]]);
});

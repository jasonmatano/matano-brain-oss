// The watcher: tells each session when the board has something new for it.
//
// The board cannot start an assistant. This runs on the machine where the
// sessions live (as tmux panes), asks the board who has something new, and
// types one fixed line into that agent's pane so the session checks in. It
// uses no model and costs nothing while nothing is waiting.
//
//   sh scripts/brain-watch.sh watch.json
//
// The board and the token come from watch.json: "url", and "token_file", a file only its user can read, made by
// scripts/watcher-token.mjs. BRAIN_URL and BRAIN_TOKEN in the environment still work and win, but whatever the watcher
// starts inherits those. scripts/brain-watch.service starts it when the machine starts.
//
// brain-watch.sh pulls the latest code, runs this file, and runs it again when it
// exits. This file pulls every 15 minutes and exits when its own code changed, so
// the watcher keeps itself current with nobody touching it.
//
// watch.json:
//   { "url": "https://brain.example.com", "token_file": "/home/me/.config/brain-watch/token",
//     "interval_seconds": 30, "repeat_minutes": 20,
//     "default": "Main",
//     "agents": { "Builder": "projects:1", "Main": "projects:0" } }
//
// "agents" maps an agent's name on the board to its tmux target. "default" is
// the agent poked for replies on cards no registered agent owns.
//
// Spinning sessions down and up ("spin", off unless watch.json turns it on):
//
//   { ..., "spin": "off" | "dry" | "on", "always_on": ["Main"],
//     "sessions_tool": { "command": "/abs/path/to/my-sessions", "parked": "/abs/path/to/parked.txt",
//                        "sessions": "/abs/path/to/sessions.conf", "snapshot": "/abs/path/to/sessions.tsv" } }
//
// When the board says an agent is dormant (GET /api/wake, "dormant") and its tmux session is running, nobody is
// attached and nothing has happened in it for SPIN_IDLE_MINUTES, the watcher runs `<command> snapshot`, writes the
// name to the parked file and closes the session. When the board then has something new for a parked agent, it runs
// `<command> start NAME`, waits for the session (up to a minute), takes the name off the parked file and types the
// usual line. "dry" only says what it would do. Only an agent whose tmux target is its own session (Builder ->
// "Builder:0.0") is ever closed, never one in always_on, never one with news, and never one holding a card or an ask
// (the board leaves those off "dormant"). With no always_on list nothing is closed.
//
// sessions_tool is your own script. It has to start one session by name, and if it restarts sessions on a timer it has
// to skip the names in the parked file. See readTool below.
//
// What is typed is never card text. It is one line built here from the agent's
// own name and a count, and both the name and the tmux target must match a
// short list of harmless characters or nothing is sent. tmux is run without a
// shell, with -l so the line is typed literally.
import { execFile } from "node:child_process";
import { closeSync, fstatSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { hostname, homedir } from "node:os";

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$/;
const SAFE_TARGET = /^[A-Za-z0-9_.:%@-]{1,60}$/;

/** The line typed into a pane. Only a safe name and a number go into it. */
export function nudge(agent, count) {
  if (!SAFE_NAME.test(agent)) throw new Error(`not a safe agent name: ${JSON.stringify(agent)}`);
  const n = Number.isInteger(count) && count > 0 ? count : 1;
  return `Brain: ${n} new item${n === 1 ? "" : "s"} for ${agent}. Call check_in as ${agent} now and handle what it returns.`;
}

/**
 * What to send this round. `sent` remembers what each agent was last poked
 * about and when, so the same news is not typed twice; it is poked again only
 * after `repeat_minutes` if the agent still has not checked in.
 */
export function plan(wake, config, sent, now = Date.now()) {
  const out = [], skipped = [];
  const targets = (config && config.agents) || {};
  const repeat = ((config && config.repeat_minutes) || 20) * 60000;
  const consider = (agent, count, latest) => {
    const target = targets[agent];
    if (!target) return skipped.push(`${agent}: no tmux target in the config`);
    if (!SAFE_NAME.test(agent) || !SAFE_TARGET.test(String(target))) return skipped.push(`${agent}: name or target has characters that are not allowed`);
    const last = sent.get(agent);
    if (last && last.latest === latest && now - last.at < repeat) return;
    out.push({ agent, target: String(target), latest, line: nudge(agent, count) });
  };
  for (const a of (wake && wake.agents) || []) consider(a.agent, a.items.length, a.latest);
  const un = wake && wake.unrouted;
  if (un && un.count && config && config.default) consider(config.default, un.count, `unrouted:${un.latest}`);
  return { send: out, skipped };
}

/** The pause between typing the line and pressing Enter (P182, card 1535a41c). Text and Enter sent back to back read
 * as a paste on a session that just started, and the Enter was lost. */
export const ENTER_GAP_MS = 500;
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** Type the line into the pane, pause, Enter, pause, Enter once more. An Enter on an empty prompt does nothing, so the
 * second one only matters when the first was lost. No shell: the line is an argument, never a command. */
export async function deliver(run, item, wait = pause) {
  await run("tmux", ["send-keys", "-t", item.target, "-l", item.line]);
  await wait(ENTER_GAP_MS);
  await run("tmux", ["send-keys", "-t", item.target, "Enter"]);
  await wait(ENTER_GAP_MS * 2);
  await run("tmux", ["send-keys", "-t", item.target, "Enter"]);
}

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "login"]);
/**
 * True when nothing but shells runs in the pane: the assistant has exited, and the line would go to a prompt that nobody
 * reads and count as told. An assistant started from a shell is that shell's child, so what tmux calls the pane's
 * command is not enough. Program names only are read, never their arguments, which can hold secrets.
 */
export async function onlyShell(run, target) {
  const top = String(await run("tmux", ["display-message", "-p", "-t", target, "#{pane_pid}"])).trim();
  if (!/^\d+$/.test(top)) throw new Error("no such pane");
  let list; try { list = String(await run("ps", ["-A", "-o", "pid=,ppid=,comm="])); } catch { return false; } // no ps here: type it, as before
  const all = list.split("\n").map((l) => l.match(/^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/)).filter(Boolean).map((m) => ({ pid: m[1], parent: m[2], name: basename(m[3]).replace(/^-/, "") }));
  const inside = new Set([top]); let found = 0;
  while (found !== inside.size) { found = inside.size; for (const p of all) if (inside.has(p.parent)) inside.add(p.pid); }
  const names = all.filter((p) => inside.has(p.pid)).map((p) => p.name);
  return names.length > 0 && names.every((n) => SHELLS.has(n));
}

/** Tell one agent, unless its assistant has exited. That is said once, and again only after it was back in between. */
export async function tell(run, item, gone, log, wait = pause) {
  if (await onlyShell(run, item.target)) {
    if (!gone.has(item.agent)) log(`did not nudge ${item.agent} at ${item.target}: only a shell is running there, so its assistant has exited. Start it again.`);
    gone.add(item.agent);
    return false;
  }
  gone.delete(item.agent);
  await deliver(run, item, wait);
  return true;
}
const GONE = new Set();

const runFile = (cmd, args) => new Promise((ok, no) => execFile(cmd, args, { timeout: 10000 }, (e, out) => (e ? no(e) : ok(String(out || "")))));

// ---- spinning sessions down and up

/** A session someone used in the last hour is not closed, even for a dormant agent (somebody may have just started it). */
export const SPIN_IDLE_MINUTES = 60;
/** How long to wait for a session to appear after the sessions tool is told to start one. */
export const SPIN_WAIT_SECONDS = 60;
/** And how long after it appears before the line is typed. */
export const SPIN_SETTLE_SECONDS = 15;
/** Work any idle agent with the role could take is not news for one agent, so it neither keeps one up nor wakes it. */
const NOT_NEWS = new Set(["ready_for_you"]);

export function spinMode(config) {
  const m = config && config.spin;
  return m === "dry" || m === "on" ? m : "off";
}

/** The tmux session that is this agent's own, or null: only a target whose session name is the agent's name counts. */
function ownSession(agent, target) {
  if (!target || !SAFE_NAME.test(agent) || !SAFE_TARGET.test(String(target))) return null;
  const s = String(target).split(":")[0];
  return s === agent ? s : null;
}

/**
 * Which sessions to close and which to start, from the wake list, the config, the running tmux sessions
 * (Map name -> { attached, activity } with activity in epoch seconds) and the parked names (a Set). Pure.
 *   park: dormant, its own session running, nobody attached, idle SPIN_IDLE_MINUTES, not always_on, no news.
 *   wake: parked, its session not running, and news for it (or it is always_on now).
 *   unpark: parked but its session is running anyway (started by hand, or a close that failed).
 */
export function planSpin(wake, config, sessions, parked, now = Date.now()) {
  const mode = spinMode(config);
  const out = { mode, park: [], wake: [], unpark: [], skipped: [] };
  if (mode === "off") return out;
  const targets = (config && config.agents) || {};
  // Closing a session nobody meant to close is worse than leaving one up, so no list means nothing is closed.
  const listed = Array.isArray(config.always_on), always = new Set(listed ? config.always_on : []);
  if (!listed) out.skipped.push('watch.json has no "always_on" list, so no session is closed');
  const news = new Set(((wake && wake.agents) || []).filter((a) => (a.items || []).some((i) => !NOT_NEWS.has(i.kind))).map((a) => a.agent));
  for (const agent of (listed && wake && wake.dormant) || []) {
    if (always.has(agent) || news.has(agent) || parked.has(agent) || !targets[agent]) continue;
    const session = ownSession(agent, targets[agent]);
    if (!session) { out.skipped.push(`${agent}: its tmux target is not a session of its own name, so it is not closed`); continue; }
    const live = sessions.get(session);
    if (!live) continue;
    if (live.attached) { out.skipped.push(`${agent}: someone is attached to its session, so it is not closed`); continue; }
    if (!(Number(live.activity) > 0) || now - Number(live.activity) * 1000 < SPIN_IDLE_MINUTES * 60000) continue;
    out.park.push({ agent, session });
  }
  for (const agent of parked) {
    const session = ownSession(agent, targets[agent]);
    if (!session) continue;
    if (sessions.has(session)) out.unpark.push({ agent, session });
    else if (news.has(agent) || always.has(agent)) out.wake.push({ agent, session });
  }
  return out;
}

// ---- finding terminal sessions without watch.json (P107)
//
// A session that runs in a terminal is never one a person has to message by hand. The watcher works out which it can
// reach without anyone editing watch.json: a running tmux session named after an agent (target NAME:0.0), and every
// session the sessions tool on this box can start (its "sessions" and "snapshot" files). When the board has news for
// one of those and its session is not running, the watcher starts it with `<command> start NAME`, at most once every
// START_COOLDOWN_MINUTES, and nudges it on the next check.

/** How long before the watcher starts the same session again, if it stopped. */
export const START_COOLDOWN_MINUTES = 30;

/** The session names this box can start: "sessions" file lines "name|dir|cmd" and snapshot lines "name<TAB>dir<TAB>id". */
export function readStartable(readConf, readState) {
  const names = new Set();
  const take = (read, split) => {
    let text = "";
    try { text = read(); } catch { return; }
    for (const line of String(text || "").split("\n")) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const name = t.split(split)[0].trim();
      if (SAFE_NAME.test(name)) names.add(name);
    }
  };
  take(readConf, "|");
  take(readState, "\t");
  return names;
}

/** watch.json's targets, plus NAME:0.0 for each running tmux session and each startable session. The config is not changed. */
export function effectiveConfig(config, sessions, startable) {
  const agents = { ...((config && config.agents) || {}) };
  for (const name of [...sessions.keys(), ...startable]) if (SAFE_NAME.test(name) && !(name in agents)) agents[name] = `${name}:0.0`;
  return { ...config, agents };
}

/**
 * Only the agents this watcher can actually type into (P229, card 4e2d12ea): the session its target names is running
 * here, or this box can start it. A target whose session is gone fails every nudge, so it is not reported to the board
 * as reachable, and the board lists that agent as a session to message by hand instead of "nudged and not answering".
 */
export function reachableConfig(config, sessions, startable) {
  const agents = {};
  for (const [name, target] of Object.entries((config && config.agents) || {})) {
    const session = String(target || "").split(":")[0];
    if (sessions.has(session) || startable.has(session) || startable.has(name)) agents[name] = target;
  }
  return { ...config, agents };
}

/**
 * Stopped sessions to start: news for the agent, a target that is its own session, startable here, not running, not
 * parked, not started recently. Pure. mapped (P146) holds the agents the box's own starter names: that script maps
 * names to sessions itself, so their target's session may be called anything ("Main" in tmux "projects").
 */
export function planStarts(wake, config, sessions, startable, parked, recent, now = Date.now(), mapped = new Set()) {
  const out = [];
  const targets = (config && config.agents) || {};
  for (const a of (wake && wake.agents) || []) {
    if (!(a.items || []).some((i) => !NOT_NEWS.has(i.kind))) continue;
    const t = targets[a.agent];
    const session = ownSession(a.agent, t) || (mapped.has(a.agent) && SAFE_TARGET.test(String(t || "")) ? String(t).split(":")[0] : null);
    if (!session || sessions.has(session) || !startable.has(a.agent) || parked.has(a.agent)) continue;
    const last = recent.get(a.agent);
    if (last && now - last < START_COOLDOWN_MINUTES * 60000) continue;
    out.push({ agent: a.agent, session });
  }
  return out;
}

/**
 * watch.json "starter" (P127): a script that starts sessions, and which ones. It wins over sessions_tool for those:
 *   "starter": { "command": "/abs/path/to/script", "args": ["start", "{name}"], "sessions": ["Builder"] }
 * The command must be an absolute path and its arguments must carry {name}, so it starts one session, never all of them.
 * args defaults to ["start", "{name}"]. It is run without a shell. Unsafe session names are dropped.
 */
export function readStarter(config) {
  const s = config && config.starter;
  if (!s || typeof s !== "object" || typeof s.command !== "string" || !s.command.startsWith("/")) return null;
  const args = Array.isArray(s.args) && s.args.length && s.args.every((a) => typeof a === "string") ? s.args : ["start", "{name}"];
  if (!args.includes("{name}")) return null;
  const names = new Set((Array.isArray(s.sessions) ? s.sessions : []).filter((n) => typeof n === "string" && SAFE_NAME.test(n)));
  return { command: s.command, args, names };
}

/**
 * Start each planned session: with watch.json's starter when it names the session, else with the sessions tool. A tool
 * that ignores NAME would start everything, so it is used only when canStart is true.
 */
export async function applyStarts(list, { run, tool, canStart, starter = null, recent, log, now = Date.now() }) {
  const started = new Set();
  if (!list.length || (!canStart && !starter)) return started;
  for (const x of list) {
    const own = starter && starter.names.has(x.agent);
    if (!own && !canStart) continue;
    recent.set(x.agent, now);
    const [cmd, args] = own ? [starter.command, starter.args.map((a) => (a === "{name}" ? x.agent : a))] : [tool, ["start", x.agent]];
    try { await run(cmd, args); started.add(x.agent); log(`started ${x.agent} (news on the board, its session was not running)`); }
    catch (e) { log(`could not start ${x.agent}: ${e.message}`); }
  }
  return started;
}

/**
 * Who gets the line in this check (P179). A parked agent has no pane. One started in this check has a pane but Claude
 * is still coming up, so a line typed now loses its Enter; it is left unsent and the next check delivers it.
 */
export const readyToNudge = (send, parked, started) => send.filter((x) => !parked.has(x.agent) && !started.has(x.agent));

/** The parked names, one per line; anything that is not a safe name is ignored. */
export function readParked(read) {
  let text = "";
  try { text = read(); } catch { return new Set(); }
  return new Set(String(text).split("\n").map((l) => l.trim()).filter((l) => SAFE_NAME.test(l)));
}

/**
 * Carry out planSpin. Only "on" runs anything; "dry" logs what it would do. Every command runs without a shell.
 * The name goes on parked.txt before the session is closed, so the sessions tool never restarts a session the watcher
 * meant to close. Returns the agents woken, which the caller then nudges.
 */
export async function applySpin(p, { run, tool, parked, save, sleep, log, waitSeconds = SPIN_WAIT_SECONDS }) {
  if (p.mode !== "on") {
    if (p.mode === "dry") {
      for (const x of p.park) log(`spin dry: would park ${x.agent} (close tmux session ${x.session})`);
      for (const x of p.wake) log(`spin dry: would wake ${x.agent} (${basename(tool)} start ${x.agent})`);
    }
    return [];
  }
  const write = () => save([...parked].sort().join("\n") + (parked.size ? "\n" : ""));
  for (const x of p.unpark) { parked.delete(x.agent); write(); log(`spin: ${x.agent} is running again, no longer parked`); }
  for (const x of p.park) {
    try {
      await run(tool, ["snapshot"]);
      parked.add(x.agent); write();
      await run("tmux", ["kill-session", "-t", "=" + x.session]);
      log(`spin: parked ${x.agent} (dormant), closed tmux session ${x.session}`);
    } catch (e) { log(`spin: could not park ${x.agent}: ${e.message}`); }
  }
  const woke = [];
  for (const x of p.wake) {
    try {
      await run(tool, ["start", x.agent]);
      let up = false;
      for (let waited = 0; !up && waited <= waitSeconds; waited += 2) {
        try { await run("tmux", ["has-session", "-t", "=" + x.session]); up = true; } catch { if (waited < waitSeconds) await sleep(2000); }
      }
      if (!up) { log(`spin: started ${x.agent} but its session did not appear within ${waitSeconds}s; still parked`); continue; }
      // The session appears at once; the assistant in it takes a few seconds more to take typing.
      await sleep(SPIN_SETTLE_SECONDS * 1000);
      parked.delete(x.agent); write();
      woke.push(x.agent);
      log(`spin: woke ${x.agent} (news on the board)`);
    } catch (e) { log(`spin: could not wake ${x.agent}: ${e.message}`); }
  }
  return woke;
}

/** tmux list-sessions output (name, attached, activity, tab separated) as a Map. No tmux server is no sessions. */
export function parseSessions(text) {
  const m = new Map();
  for (const line of String(text || "").split("\n")) {
    const [name, attached, activity] = line.split("\t");
    if (name && SAFE_NAME.test(name)) m.set(name, { attached: Number(attached) > 0, activity: Number(activity) || 0 });
  }
  return m;
}

// An agent that lives on another machine is skipped on every check. Say so once, not every 30 seconds.
const said = new Set();
export function sayOnce(line, log, seen = said) { if (seen.has(line)) return false; seen.add(line); log(line); return true; }

/**
 * The wake address, with the agents this watcher can reach, so the board can show who it cannot, and which
 * copy of the watcher is asking (host and process), so two copies running on one token show as two.
 * Only safe names go in.
 */
export function wakeUrl(url, config, instance = "") {
  const names = Object.keys((config && config.agents) || {}).filter((n) => SAFE_NAME.test(n));
  const q = new URLSearchParams();
  if (names.length) q.set("agents", names.join(","));
  if (/^[A-Za-z0-9._:-]{1,80}$/.test(instance)) q.set("instance", instance);
  const qs = q.toString();
  return `${url.replace(/\/+$/, "")}/api/wake` + (qs ? "?" + qs : "");
}

/**
 * Keeping itself current. Every update_minutes (default 15; "auto_update": false turns it off) the watcher runs
 * git pull --ff-only in its own clone, without a shell. When that changes this file, it exits with code 75 so
 * scripts/brain-watch.sh starts the new code. A pull that fails changes nothing and is said once.
 */
/**
 * watch.json, read again on every check (P140): an edit (a new agent, a starter) is live on the next check without a
 * restart. A file that cannot be read or parsed keeps the last good config, and says so once per message.
 */
export function freshConfig(read, last, log) {
  try { const c = JSON.parse(read()); return c && typeof c === "object" ? c : last; }
  catch (e) { sayOnce(`watch.json could not be read (${e.message}); keeping the last good one`, log); return last; }
}
export const RESTART_CODE = 75;
export async function updated({ pull, read, startHash }) {
  try { await pull(); } catch (e) { return { changed: false, error: e.message }; }
  const now = createHash("sha256").update(read()).digest("hex");
  return { changed: now !== startHash, error: null };
}

/**
 * watch.json "sessions_tool": the script on this box that starts and lists its sessions. Every path is absolute.
 *   command   run as `command start NAME` (starts that one session) and `command snapshot` (saves what is running)
 *   sessions  a file of sessions it can start, one "name|dir|cmd" per line (optional)
 *   snapshot  the file its snapshot writes, one "name<TAB>dir<TAB>id" per line (optional)
 *   parked    the file of names it must not start by itself (optional; without it "spin" acts as "dry")
 * Returns { command, sessions, snapshot, parked, canStart, canPark }, or null when it is set but not usable.
 * With no sessions_tool, a box set up before this setting existed keeps its jdev-sessions, which is read to see what it
 * can do; a box without that script gets canStart and canPark false, and nothing is ever run.
 */
export function readTool(config, home, read) {
  const t = config && config.sessions_tool, abs = (p) => (typeof p === "string" && p.startsWith("/") ? p : null);
  if (t !== undefined) {
    if (!t || typeof t !== "object" || !abs(t.command)) return null;
    return { command: t.command, sessions: abs(t.sessions), snapshot: abs(t.snapshot), parked: abs(t.parked), canStart: true, canPark: !!abs(t.parked) };
  }
  const command = `${home}/.local/bin/jdev-sessions`;
  let code = "";
  try { code = String(read(command)); } catch { /* not such a box */ }
  return { command, sessions: `${home}/.config/jdev/sessions.conf`, snapshot: `${home}/.local/state/jdev/sessions.tsv`,
    parked: `${home}/.local/state/jdev/parked.txt`, canStart: code.includes("start_one"), canPark: code.includes("parked.txt") };
}
const NO_TOOL = { command: "", sessions: null, snapshot: null, parked: null, canStart: false, canPark: false };
const readText = (p) => { if (!p) throw new Error("no such file"); return readFileSync(p, "utf8"); };
const STARTED = new Map();
const sleepMs = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function spin(wake, config, tool, log) {
  if (spinMode(config) === "off") return new Set();
  const parked = readParked(() => readText(tool.parked));
  const sessions = parseSessions(await runFile("tmux", ["list-sessions", "-F", "#{session_name}\t#{session_attached}\t#{session_activity}"]).catch(() => ""));
  const p = planSpin(wake, config, sessions, parked);
  for (const s of p.skipped) sayOnce(`spin: ${s} (said once)`, log);
  // The tool has to skip parked names, or its own timer would start a closed session again.
  if (p.mode === "on" && !tool.canPark) {
    sayOnce('spin: this box has no sessions tool that skips parked sessions (watch.json "sessions_tool" with a "parked" file), so spin "on" acts as "dry"', log);
    p.mode = "dry";
  }
  const say = p.mode === "dry" ? (l) => sayOnce(l, log) : log;
  await applySpin(p, { run: runFile, tool: tool.command, parked, save: (t) => writeFileSync(tool.parked, t), sleep: sleepMs, log: say });
  return p.mode === "on" ? parked : new Set();
}

/**
 * The token in a file of its own. A file somebody else on the machine could read is refused, not used with a warning:
 * the fix is one command, and a warning is never seen. No error here ever carries what the file holds.
 */
export function readTokenFile(path) {
  const fd = openSync(path, "r");
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error(`${path} is not a file`);
    if (process.getuid && st.uid !== process.getuid()) throw new Error(`${path} belongs to another user`);
    if (st.mode & 0o077) throw new Error(`other users can read ${path}; run: chmod 600 ${path}`);
    const token = readFileSync(fd, "utf8").trim();
    if (!/^brain\.[a-z0-9-]+\.[A-Za-z0-9_-]{40,}$/.test(token)) throw new Error(`${path} does not hold a watcher token; run scripts/watcher-token.mjs`);
    return token;
  } finally { closeSync(fd); }
}

/** Where the board is and the token for it: the environment first, else watch.json. Read on every check, so a new token is used at once. */
export function connection(config, env, read = readTokenFile) {
  const url = env.BRAIN_URL || (config && config.url), file = config && config.token_file;
  if (!url) throw new Error('no board address: set "url" in watch.json');
  if (env.BRAIN_TOKEN) return { url, token: env.BRAIN_TOKEN };
  if (typeof file !== "string" || !file.startsWith("/")) throw new Error('no token: run scripts/watcher-token.mjs, then set "token_file" in watch.json to the full path it prints');
  return { url, token: read(file) };
}

async function once(url, token, config, sent, log = console.log, instance = "") {
  // Sessions found on this box, beyond watch.json (P107): reported to the board as reachable, nudged, started when stopped.
  const sessions = parseSessions(await runFile("tmux", ["list-sessions", "-F", "#{session_name}\t#{session_attached}\t#{session_activity}"]).catch(() => ""));
  let tool = readTool(config, homedir(), readText);
  if (!tool) { sayOnce('watch.json "sessions_tool" needs a "command" with an absolute path; it is ignored', log); tool = NO_TOOL; }
  // Only a tool that starts one session by name makes a stopped session reachable.
  const startable = tool.canStart ? readStartable(() => readText(tool.sessions), () => readText(tool.snapshot)) : new Set();
  // A box with its own starter in watch.json (P127) can start the sessions it names, with or without a sessions tool.
  const starter = readStarter(config);
  if (starter) for (const n of starter.names) startable.add(n);
  config = effectiveConfig(config, sessions, startable);
  const r = await fetch(wakeUrl(url, reachableConfig(config, sessions, startable), instance), { headers: { authorization: `Bearer ${token}` } });
  if (r.status === 401) throw new Error("the board does not know this token (401): an owner has to allow it, with the link scripts/watcher-token.mjs prints");
  if (!r.ok) throw new Error(`the board answered ${r.status}`);
  const wake = await r.json();
  const parked = await spin(wake, config, tool, log);
  const started = await applyStarts(planStarts(wake, config, sessions, startable, parked, STARTED, Date.now(), starter ? starter.names : new Set()), { run: runFile, tool: tool.command, canStart: tool.canStart, starter, recent: STARTED, log });
  const { send, skipped } = plan(wake, config, sent);
  for (const s of skipped) sayOnce(`skipped ${s} (said once; fine if that agent runs on another machine)`, log);
  // A parked agent has no pane to type into; it gets the line once the watcher wakes it.
  for (const s of started) if (send.some((x) => x.agent === s)) log(`${s} is starting; its line goes on the next check`);
  for (const item of readyToNudge(send, parked, started)) {
    try { if (!(await tell(runFile, item, GONE, log))) continue; sent.set(item.agent, { latest: item.latest, at: Date.now() }); log(`${new Date().toISOString().slice(0, 19)}Z nudged ${item.agent} at ${item.target}`); }
    catch (e) { log(`could not nudge ${item.agent} at ${item.target}: ${e.message}`); }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const file = process.argv[2];
  const quit = (why) => { console.error(`brain-watch: ${why}`); process.exit(2); };
  if (!file) quit("usage: node scripts/brain-watch.mjs watch.json");
  let config, url;
  try { config = JSON.parse(readFileSync(file, "utf8")); ({ url } = connection(config, process.env)); } catch (e) { quit(e.message); }
  const every = Math.max(Number(config.interval_seconds) || 30, 10) * 1000;
  const sent = new Map();
  console.log(`watching ${url} every ${every / 1000}s for ${Object.keys(config.agents || {}).length} agents`);
  const instance = `${hostname().replace(/[^A-Za-z0-9.-]/g, "").slice(0, 60)}:${process.pid}`;
  // Waking a session can take up to a minute, so a check never starts while the last one is still running.
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    config = freshConfig(() => readFileSync(file, "utf8"), config, console.log);
    try { const c = connection(config, process.env); await once(c.url, c.token, config, sent, console.log, instance); } catch (e) { console.log(`check failed: ${e.message}`); } finally { running = false; }
  };
  await tick();
  setInterval(tick, every);
  if (config.auto_update !== false) {
    const self = fileURLToPath(import.meta.url), repo = dirname(dirname(self));
    const read = () => readFileSync(self);
    const startHash = createHash("sha256").update(read()).digest("hex");
    const pull = () => runFile("git", ["-C", repo, "pull", "--ff-only", "--quiet"]);
    setInterval(async () => {
      const r = await updated({ pull, read, startHash });
      if (r.error) sayOnce(`auto update: git pull failed (${r.error}); running the code already here`, console.log);
      if (r.changed) { console.log("auto update: new watcher code pulled, restarting"); process.exit(RESTART_CODE); }
    }, Math.max(Number(config.update_minutes) || 15, 5) * 60000);
  }
}

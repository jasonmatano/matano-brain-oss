// Monitoring the watcher, so nobody is blind to nudges that stop.
//
// The board cannot start an assistant. A small program (scripts/brain-watch.mjs)
// on the machine where the sessions run polls /api/wake and types a line into
// each session that has work. If that program stops, every nudge stops with it,
// and nothing on the board would show it. So each poll stamps the time and the
// agents the watcher can reach, and watchStatus says, for the board:
//   whether a watcher has polled recently (WATCH_SILENT_MINUTES);
//   which registered agents no watcher can reach;
//   which agents have had work waiting for over an hour and have not checked in.
// The stamp is written at most once a minute, like a token's last use, and is
// not an event: it records that a program is alive, not a change to the work.
import { wakeList, misowned, openCards, waitsOnOpen, namesPerson, personNames } from "./work.js";
import { WITH_ACTIVITY, shapeCard } from "./cards.js";
import { askPerson } from "./asks.js";

export const WATCH_SILENT_MINUTES = 5;
export const NOT_RESPONDING_MINUTES = 60;
/** A copy of the watcher names itself as host:pid. */
export const WATCH_INSTANCE = /^[A-Za-z0-9._:-]{1,80}$/;
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$/;

/**
 * Stamp a poll. `name` is who polled (the token's id); `agents` is the comma list the watcher can reach;
 * `instance` is which copy of the watcher (host and process). Each copy keeps its own row, so an old copy
 * still running beside a new one shows as a second watcher instead of overwriting the new one's report.
 */
export async function notePoll(db, name, agents, instance = null) {
  if (instance && WATCH_INSTANCE.test(String(instance))) name = `${name} ${instance}`;
  const list = String(agents || "").split(",").map((s) => s.trim()).filter((s) => SAFE_NAME.test(s)).slice(0, 40);
  const json = list.length ? JSON.stringify([...new Set(list)].sort()) : null;
  await db.run(
    "INSERT INTO watchers (tenant_id, name, last_poll_at, agents_json) VALUES (?1, ?2, datetime('now'), ?3)"
    + " ON CONFLICT (tenant_id, name) DO UPDATE SET last_poll_at = excluded.last_poll_at, agents_json = excluded.agents_json"
    + " WHERE watchers.tenant_id = ?1 AND (watchers.last_poll_at < datetime('now', '-1 minute') OR COALESCE(watchers.agents_json, '') <> COALESCE(excluded.agents_json, ''))",
    String(name).slice(0, 120), json);
}

const minutesSince = (at) => at ? Math.floor((Date.now() - Date.parse(at.replace(" ", "T") + "Z")) / 60000) : null;

/** What the board shows about nudges: is a watcher alive, who it cannot reach, who is not answering. */
export async function watchStatus(db, wake = null) {
  const rows = await db.all("SELECT name, last_poll_at, agents_json FROM watchers WHERE tenant_id = ?1 ORDER BY last_poll_at DESC", );
  const watchers = rows.map((r) => ({ name: r.name, last_poll_at: r.last_poll_at, minutes: minutesSince(r.last_poll_at), agents: (() => { try { return JSON.parse(r.agents_json || "[]"); } catch { return []; } })() }));
  const live = watchers.filter((w) => w.minutes !== null && w.minutes < WATCH_SILENT_MINUTES);
  const last = watchers[0] || null;
  const state = !watchers.length ? "never" : live.length ? "ok" : "silent";
  const agents = await db.all("SELECT name, last_seen_at FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL ORDER BY name");
  const reach = new Set(live.flatMap((w) => w.agents));
  const reported = live.some((w) => w.agents.length);
  wake = wake || await wakeList(db);
  const waiting = new Map(wake.agents.map((a) => [a.agent, a.items.length]));
  // A copy that polls without saying who it reaches is an old version, worth stopping when a current one runs too.
  const oldCopies = reported ? live.filter((w) => !w.agents.length).map((w) => w.name) : [];
  const quiet = (a) => waiting.has(a.name) && (minutesSince(a.last_seen_at) ?? Infinity) >= NOT_RESPONDING_MINUTES;
  const shape = (a) => ({ agent: a.name, waiting: waiting.get(a.name), last_seen_at: a.last_seen_at || null });
  return {
    state,
    last_poll_at: last ? last.last_poll_at : null,
    silent_minutes: state === "silent" ? last.minutes : null,
    watchers,
    // Who the watcher reaches is known only once a live watcher says so. Until then nobody is called unreachable
    // or not answering, and the board asks for the watcher to be updated instead.
    knows_reach: reported,
    old_copies: oldCopies,
    unreachable: reported ? agents.filter((a) => !reach.has(a.name)).map((a) => a.name) : [],
    // Nudged and still silent: a real problem. Only agents the watcher reaches.
    not_responding: reported ? agents.filter((a) => reach.has(a.name) && quiet(a)).map(shape) : [],
    // Work waiting on sessions no watcher reaches (a chat someone messages by hand). Not a fault, just who to message.
    chat_waiting: reported ? agents.filter((a) => !reach.has(a.name) && quiet(a)).map(shape) : [],
    // Open cards owned by a name that is not an agent or a person: nothing can nudge them.
    misowned: (await misowned(db)).length,
  };
}

// Cards held by a chat session no watcher reaches move only when the person messages that session. When such a session
// has let its work sit for CHAT_IDLE_MINUTES, the person gets one ask with the cards and the message to paste, so the
// cards are never buried in Working. One open ask per session at a time; once answered, the clock starts again.
export const CHAT_IDLE_MINUTES = 60;
export const BRAIN = { name: "Brain", kind: "assistant" };
const PRI = { urgent: 0, high: 1, normal: 2, low: 3 };
export async function askAboutChatCards(db, now = Date.now(), wake = null) {
  const status = await watchStatus(db, wake);
  if (!status.knows_reach) return [];
  const chats = new Set(status.unreachable);
  const cutoff = new Date(now - CHAT_IDLE_MINUTES * 60000).toISOString().replace("T", " ").slice(0, 19);
  const agents = await db.all("SELECT name, last_seen_at FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL");
  const asked = new Set((await db.all("SELECT DISTINCT card_id FROM asks WHERE tenant_id = ?1 AND state = 'open'")).map((r) => r.card_id));
  const open = await openCards(db);
  // Needs you is read too: a card the ask itself moved there still counts as this session's open ask.
  const cards = (await db.all(`${WITH_ACTIVITY} WHERE tenant_id = ?1 AND lane IN ('progress', 'staging', 'queued', 'needs') AND owner IS NOT NULL`)).map(shapeCard);
  const filed = [];
  for (const a of agents) {
    if (!chats.has(a.name) || (a.last_seen_at && a.last_seen_at > cutoff)) continue;
    const held = cards.filter((c) => c.owner === a.name);
    if (!held.length || held.some((c) => asked.has(c.id))) continue;
    const idle = held.filter((c) => c.lane !== "needs" && (c.last_activity_at || c.updated_at) < cutoff && !waitsOnOpen(c, open))
      .sort((x, y) => (PRI[x.priority] ?? 2) - (PRI[y.priority] ?? 2) || (x.last_activity_at < y.last_activity_at ? -1 : 1));
    if (!idle.length) continue;
    const list = idle.slice(0, 6).map((c) => c.title.slice(0, 70) + " (" + c.id.slice(0, 8) + ")").join("; ");
    // Cards that say they wait on the person's say get a plain instruction to turn that into asks, so the person
    // gets the drafts themselves next, not another round of "message the session".
    const people = await personNames(db);
    const owed = idle.filter((c) => namesPerson(c, people)).map((c) => c.id.slice(0, 8));
    const owe = owed.length ? ` ${owed.join(" and ")} ${owed.length === 1 ? "says it waits" : "say they wait"} on my approval: put each item to me now with ask_person (kind approval, the full text in how), one per item.` : "";
    const more = idle.length > 6 ? " and " + (idle.length - 6) + " more" : "";
    await askPerson(db, BRAIN, idle[0].id, [{
      kind: "action",
      text: `Message ${a.name}: ${idle.length === 1 ? "a card it holds has" : idle.length + " cards it holds have"} not moved for over an hour, and only your message wakes it`.slice(0, 240),
      how: [`Open the ${a.name} window or chat.`, `Paste: Check in on the Brain as "${a.name}" and move these cards now: ${list}${more}. Do every step that needs nothing from me, and ask me with ask_person for anything that does.${owe}`.slice(0, 1500), "Press Done here."].join("\n"),
      then: `${a.name} checks in and works its cards. Anything it needs from you comes as its own ask. If they sit for another hour, you are asked again.`,
    }]);
    filed.push({ agent: a.name, card_id: idle[0].id, cards: idle.length });
  }
  return filed;
}

// Agents, roles, projects and a workspace's own lists.
//
// An agent is a named assistant: a provider, the account it runs under and
// the roles it holds. A project is an outcome several agents share: an
// assistant proposes its plan (cards, and who is on it), a person approves it,
// and only then can its cards start. Every write is recorded in events first,
// as in src/cards.js, and the actor comes from the session or token.
import { recentErrors, askRefusals } from "./errors.js";
import { standing, dueForReview } from "./knowledge.js";
import { HttpError, PRIORITIES, WITH_ACTIVITY, cleanFields, createCard, inbox, openEvent, closeEvent, requireActor, shapeCard, summariesDue, wakeAgent } from "./cards.js";
import { listAsks } from "./asks.js";
import { CAPTURE_AREA } from "./capture.js";
import { chosenBefore } from "./learn.js";
import { DEFAULT_ZONE, dayIn, isZone, startOfDay, zoneOf } from "./zone.js";

export const PROVIDERS = ["claude", "chatgpt", "codex", "grok", "cursor", "other"];
export const PROJECT_STATUS = ["draft", "proposed", "active", "done", "parked"];
/** The roles a workspace starts with. An owner replaces the list in settings. */
export const DEFAULT_ROLES = ["Coordinator", "Engineer", "Marketing", "Sales", "Support", "Operations", "Browser work", "Reviewer"];
// leads: the coordinators idle cards go to, first registered one first (src/idle.js).
const LISTS = { roles: DEFAULT_ROLES, businesses: [], leads: [] };
/** An agent that checked in within this many minutes counts as active. */
export const ACTIVE_MINUTES = 60;
/**
 * No card written for this many hours, with nothing open, is dormant (the owner, 19 Nov, card 02715d38: "Count only card
 * work"). The clock is the agent's last card write (a line, a change, an ask or a new card carrying its name), or when it
 * registered if it never wrote. A check-in is not work: nudged sessions check in all day and looked busy.
 */
export const DORMANT_HOURS = 24;
/** Dormant this many days is retired (removed_at set, rows and history kept). */
export const RETIRE_DAYS = 30;

const text = (v, name, max, { required = false } = {}) => {
  if (v === undefined || v === null || v === "") { if (required) throw new HttpError(400, `${name} is needed`); return null; }
  if (typeof v !== "string") throw new HttpError(400, `${name} is text`);
  const t = v.trim();
  if (!t) { if (required) throw new HttpError(400, `${name} is needed`); return null; }
  if (t.length > max) throw new HttpError(400, `${name} is longer than ${max} characters`);
  return t;
};
const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const parse = (json, otherwise) => { try { return JSON.parse(json); } catch { return otherwise; } };

/** Run a write between an opened and a closed event. */
async function recorded(db, who, kind, subject, changes, write) {
  const ev = await openEvent(db, { subject, actor: who, kind, changes });
  try {
    const out = await write();
    await closeEvent(db, ev, "done");
    return out;
  } catch (e) {
    await closeEvent(db, ev, "refused", String((e && e.message) || e).slice(0, 200));
    throw e;
  }
}

// ---- settings: the workspace's own lists, and its time zone (src/zone.js)

export async function getSettings(db) {
  const out = { roles: [...LISTS.roles], businesses: [...LISTS.businesses], leads: [...LISTS.leads], timezone: DEFAULT_ZONE };
  for (const r of await db.all("SELECT key, value_json FROM settings WHERE tenant_id = ?1")) {
    const v = parse(r.value_json, null);
    if (r.key in LISTS && Array.isArray(v)) out[r.key] = v;
    if (r.key === "timezone" && isZone(v)) out.timezone = v;
  }
  return out;
}

export async function putSetting(db, actor, key, value) {
  const who = requireActor(actor);
  if (key === "timezone") {
    const zone = text(value, "a time zone", 64, { required: true });
    if (!isZone(zone)) throw new HttpError(400, "timezone is a name such as America/New_York or Europe/London");
    return saveSetting(db, who, key, zone);
  }
  if (!(key in LISTS)) throw new HttpError(404, `no setting named ${key}`);
  if (!Array.isArray(value) || value.length > 40) throw new HttpError(400, `${key} is a list of at most 40 names`);
  const names = value.map((v) => text(v, "a name", 60, { required: true }));
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) throw new HttpError(400, "a name appears twice");
  if (key === "roles" && !names.length) throw new HttpError(400, "a workspace needs at least one role");
  return saveSetting(db, who, key, names);
}

async function saveSetting(db, who, key, value) {
  await recorded(db, who, "setting", `setting:${key}`, { [key]: value }, () => db.run(
    "INSERT INTO settings (tenant_id, key, value_json, updated_by) VALUES (?1, ?2, ?3, ?4)"
    + " ON CONFLICT (tenant_id, key) DO UPDATE SET value_json = ?3, updated_by = ?4, updated_at = datetime('now')",
    key, JSON.stringify(value), who.name));
  return getSettings(db);
}

// ---- agents

// Sessions keep roles current themselves (the owner, 19 Nov, card d5480341: "you should be able to make these changes. so
// build it so you can handle this."). An assistant may add roles to the workspace's list, never remove one, and set
// which roles a registered agent holds. Every change is an event naming who made it.
export async function addRoles(db, actor, roles) {
  const who = requireActor(actor);
  if (!Array.isArray(roles) || !roles.length || roles.length > 10) throw new HttpError(400, "roles is a list of 1 to 10 names");
  const names = roles.map((r) => text(r, "a role", 60, { required: true }));
  const now = (await getSettings(db)).roles;
  const add = [...new Set(names)].filter((n) => !now.some((x) => x.toLowerCase() === n.toLowerCase()));
  if (!add.length) return getSettings(db);
  return putSetting(db, who, "roles", [...now, ...add]);
}
export async function setAgentRoles(db, actor, name, roles) {
  const who = requireActor(actor);
  const a = await agentByName(db, String(name || "").trim());
  if (!a) throw new HttpError(404, `no agent named ${name}; list_agents gives the names`);
  if (!Array.isArray(roles) || roles.length > 20) throw new HttpError(400, "roles is a list");
  const known = (await getSettings(db)).roles;
  const unknown = roles.filter((r) => !known.includes(r));
  if (unknown.length) throw new HttpError(400, `not a role in this workspace: ${unknown.join(", ")}. Add it first with add_roles.`);
  const next = [...new Set(roles)];
  await recorded(db, who, "agent", `agent:${a.name}`, { roles: [parse(a.roles_json, []), next] }, () => db.run(
    "UPDATE agents SET roles_json = ?2 WHERE tenant_id = ?1 AND id = ?3", JSON.stringify(next), a.id));
  return shapeAgent(await agentByName(db, a.name));
}

const shapeAgent = (r) => ({
  id: r.id, name: r.name, provider: r.provider, account: r.account || null, roles: parse(r.roles_json, []),
  note: r.note || null, last_seen_at: r.last_seen_at || null,
});
const agentByName = (db, name) => db.first("SELECT * FROM agents WHERE tenant_id = ?1 AND name = ?2 AND removed_at IS NULL", name);

/** Add an agent, or change the one with that name. Saving a dormant or retired agent brings it back. */
export async function putAgent(db, actor, input, { why = "saved" } = {}) {
  const who = requireActor(actor);
  if (!input || typeof input !== "object") throw new HttpError(400, "send the agent as an object");
  const name = text(input.name, "name", 120, { required: true });
  if (!PROVIDERS.includes(input.provider)) throw new HttpError(400, `provider is one of ${PROVIDERS.join(", ")}`);
  const account = text(input.account, "account", 200); let note = text(input.note, "note", 500);
  const roles = input.roles === undefined ? [] : input.roles;
  if (!Array.isArray(roles) || roles.length > 20) throw new HttpError(400, "roles is a list");
  const known = (await getSettings(db)).roles;
  const unknown = roles.filter((r) => !known.includes(r));
  if (unknown.length) throw new HttpError(400, `not a role in this workspace: ${unknown.join(", ")}`);
  const existing = await db.first("SELECT id, note, dormant_at FROM agents WHERE tenant_id = ?1 AND name = ?2", name);
  const id = existing ? existing.id : crypto.randomUUID();
  // A save that does not send a note keeps the one it has; only a sent note, or an empty one, changes it.
  if (existing && !("note" in input)) note = existing.note;
  if (existing && existing.dormant_at) await wakeAgent(db, who, name, why);
  await recorded(db, who, "agent", `agent:${name}`, { provider: input.provider, account, roles, note }, () => (existing
    ? db.run("UPDATE agents SET provider = ?2, account = ?3, roles_json = ?4, note = ?5, removed_at = NULL WHERE tenant_id = ?1 AND id = ?6",
      input.provider, account, JSON.stringify(roles), note, id)
    : db.run("INSERT INTO agents (tenant_id, id, name, provider, account, roles_json, note) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
      id, name, input.provider, account, JSON.stringify(roles), note)));
  return shapeAgent(await agentByName(db, name));
}

/**
 * An assistant adds itself to the board, so a new session can start working
 * without waiting for an owner. It can only add: an agent that exists is
 * changed or removed by an owner, on the Agents page.
 */
export async function registerAgent(db, actor, input) {
  const name = text(input && input.name, "name", 120, { required: true });
  // A dormant or retired agent registering again under its name is back (putAgent wakes it). Any other is refused.
  const existing = await db.first("SELECT id, dormant_at FROM agents WHERE tenant_id = ?1 AND name = ?2", name);
  if (existing && !existing.dormant_at) {
    throw new HttpError(409, `an agent named ${name} already exists; check in as it, or ask an owner to change it on the Agents page`);
  }
  const agent = await putAgent(db, actor, input, { why: "register_agent" });
  return { ...agent, start_here: startHere(agent.name) };
}

/**
 * What a newly registered assistant does next, and the same rules as one block to keep in its own memory.
 * Chat assistants (ChatGPT, Codex, Grok) forget the board between conversations unless they save this.
 */
export function startHere(name) {
  const rules = [
    `I am "${name}" on the Brain, the shared task board this workspace connects to as an MCP server. I always use exactly this name as a card's owner and in check_in.`,
    `1. Start of every session, and before any work: check_in with agent "${name}". Work what it returns in order: inbox, then cards assigned to me (claim each at once), then cards I hold, then do_now and cards ready for my roles. On every write (add_log, update_card, ask_person, create_card) I pass agent "${name}": agents on one account share a login, and that is how the board tells me apart.`,
    `2. Claim a card with update_card: if_version (the version I read), lane "progress", owner "${name}", action (my next step). If it changed since I read it, someone else has it; pick another.`,
    "3. Write progress on the card with add_log as I go. Log lines are never edited or removed. Never work on a card someone else owns.",
    "   a. To hand a card to another agent, set owner to its name with update_card, with the next step in action. Writing its name in a log line tells it nothing.",
    "   b. To ask another agent something while I keep the card, add_log with to set to its exact name; that line reaches its inbox and the watcher.",
    "4. To file new work: create_card with a title, area and the next step in action. Search with list_cards first so I do not file it twice.",
    "5. When I need the person, ask_person is the only way. Each ask stands alone (never 'see the log'), one thing per ask, and says what happens once answered (then).",
    "   f. Drafts, copy, plans or anything else for the person to review or approve go to them in the same turn I finish them: one approval ask per item, with the full text in how. Never leave them only in a log line, and never make my next step \"review the drafts before seeking approval\": the ask is the next step.",
    "   a. Anything they choose (a price, how many, which one, whether) is kind decision: 2 to 5 options, my recommendation first, and because (why).",
    "   b. Something they do is kind action: text starts with a verb, how is the exact steps one per line with the links.",
    "   c. A yes or no to go ahead (a release, a cost, a production change) is kind approval: how says exactly what is approved and what it costs.",
    "   d. A value only they know, with nothing to offer as options, is an action that says \"Reply with ...\".",
    "   e. Never move a card to Needs you myself and never write questions in a log line or my next step; the person answers from a queue on a phone.",
    "   g. A next step that waits names what it waits on: a card id in waiting (file the card if none exists), or an ask. Never \"wait for X\" with waiting empty.",
    "6. Built and waiting on a release: lane \"staging\", and in the same turn either ask_person for the approval or put the card it waits on (its id) in waiting.",
    "7. Finished: lane \"done\" with a summary of what shipped and where.",
    "8. Before asking, call recall: the person may already have answered. When they decide something that will matter again, call remember.",
    "9. If I am a chat session, nothing types into my window: the person messages me. Each time they do, check_in first.",
    "10. Call guide once for the full rules.",
  ].join("\n");
  return {
    now: [`Save the remember_this text below to your memory now, if you have memory.`, `Call guide once and read it.`, `Call check_in with agent "${name}" and start on what it returns.`],
    remember_this: rules,
  };
}

export async function removeAgent(db, actor, id) {
  const who = requireActor(actor);
  const row = await db.first("SELECT name FROM agents WHERE tenant_id = ?1 AND id = ?2 AND removed_at IS NULL", String(id || ""));
  if (!row) throw new HttpError(404, "no such agent");
  // An owner's removal clears dormant_at, so it is not taken for retired and nothing brings it back on its own.
  await recorded(db, who, "agent", `agent:${row.name}`, { removed: true },
    () => db.run("UPDATE agents SET removed_at = datetime('now'), dormant_at = NULL WHERE tenant_id = ?1 AND id = ?2", id));
  return { removed: row.name };
}

// ---- dormant and retired agents (once a day, from the watcher's clock in src/index.js)

const BRAIN = { name: "Brain", kind: "assistant" };
const stampAt = (ms) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

/** A line to an agent it has not read keeps it awake for this many days, and no longer. */
export const UNREAD_DAYS = 3;

/**
 * Agents something is open for: an open card they own, an open ask they asked, a line to them since their last
 * check-in written in the last UNREAD_DAYS. An older unread line does not count: the Brain's own hand-over notes to a
 * session that stopped (Brain-Build, quiet since 13 Nov) kept it awake for good.
 */
async function busyAgents(db, now = Date.now()) {
  const owners = await db.all("SELECT DISTINCT owner AS name FROM cards WHERE tenant_id = ?1 AND lane <> 'done' AND owner IS NOT NULL");
  const askers = await db.all("SELECT DISTINCT agent AS name FROM asks WHERE tenant_id = ?1 AND state = 'open' AND agent IS NOT NULL");
  const unread = await db.all("SELECT DISTINCT l.to_agent AS name FROM card_log l JOIN agents a ON a.tenant_id = ?1 AND a.name = l.to_agent"
    + " WHERE l.tenant_id = ?1 AND l.to_agent IS NOT NULL AND l.at > COALESCE(a.last_seen_at, '') AND l.at > ?2", stampAt(now - UNREAD_DAYS * 86400000));
  return new Set([...owners, ...askers, ...unread].map((r) => r.name));
}

/**
 * The daily sweep. An agent that has written on no card for DORMANT_HOURS (counting from when it registered if it never
 * has) and has nothing open for it becomes dormant; dormant for RETIRE_DAYS, it is retired. A dormant agent found with something
 * open is back. Never marks or retires an agent that owns an open card or has an open ask. Each change is an event.
 */
export async function sweepDormant(db, now = Date.now()) {
  const quietSince = stampAt(now - DORMANT_HOURS * 3600000);
  const retireBefore = stampAt(now - RETIRE_DAYS * 86400000);
  const busy = await busyAgents(db, now);
  const out = { dormant: [], retired: [], back: [] };
  for (const a of await db.all("SELECT id, name, created_at, last_seen_at, dormant_at FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL ORDER BY name")) {
    if (a.dormant_at) {
      if (busy.has(a.name)) { if (await wakeAgent(db, BRAIN, a.name, "open work")) out.back.push(a.name); }
      else if (a.dormant_at < retireBefore) {
        await recorded(db, BRAIN, "agent", `agent:${a.name}`, { retired: true, dormant_at: a.dormant_at }, () => db.run(
          "UPDATE agents SET removed_at = ?2 WHERE tenant_id = ?1 AND id = ?3 AND dormant_at IS NOT NULL AND removed_at IS NULL", stampAt(now), a.id));
        out.retired.push(a.name);
      }
      continue;
    }
    // One agent's last card write, answered from the newest entry of its slice of events_agent_done. One query over
    // every agent (GROUP BY agent) read every card event there is, 62 thousand rows on 8 Dec (P210).
    const last = (await db.first("SELECT MAX(at) AS at FROM events WHERE tenant_id = ?1 AND agent = ?2 AND card_id IS NOT NULL AND state = 'done'", a.name))?.at || null;
    if ((last || a.created_at) >= quietSince || busy.has(a.name)) continue;
    await recorded(db, BRAIN, "agent", `agent:${a.name}`, { dormant: true, last_card_write: last }, () => db.run(
      "UPDATE agents SET dormant_at = ?2 WHERE tenant_id = ?1 AND id = ?3 AND dormant_at IS NULL AND removed_at IS NULL", stampAt(now), a.id));
    out.dormant.push(a.name);
  }
  return out;
}

/**
 * Dormant and retired agents by name, for the watcher (GET /api/wake), which parks their sessions. An agent that owns
 * an open card or has an open ask is never on it, whatever dormant_at says. An agent an owner removed has no
 * dormant_at, so it is not on it either.
 */
export async function dormantAgents(db) {
  return (await db.all("SELECT a.name FROM agents a WHERE a.tenant_id = ?1 AND a.dormant_at IS NOT NULL"
    + " AND NOT EXISTS (SELECT 1 FROM cards c WHERE c.tenant_id = ?1 AND c.owner = a.name AND c.lane <> 'done')"
    + " AND NOT EXISTS (SELECT 1 FROM asks k WHERE k.tenant_id = ?1 AND k.agent = a.name AND k.state = 'open') ORDER BY a.name")).map((r) => r.name);
}

/** How often the sweep runs. Its last run is the settings row SWEEP_KEY, claimed atomically by the poll that runs it. */
export const SWEEP_HOURS = 24;
export const SWEEP_KEY = "dormant_sweep";

/**
 * Run sweepDormant if its last run is more than SWEEP_HOURS old, from any watcher poll. The poll that moves the stamp
 * runs it: the UPDATE only takes a stamp older than the cutoff, so two polls or two watchers cannot both claim it.
 * Returns the sweep, or null when it is not due or another poll claimed it.
 */
export async function dailySweep(db, now = Date.now()) {
  const cutoff = JSON.stringify(stampAt(now - SWEEP_HOURS * 3600000));
  const last = await db.first("SELECT value_json FROM settings WHERE tenant_id = ?1 AND key = ?2", SWEEP_KEY);
  if (last && last.value_json >= cutoff) return null;
  const stamp = JSON.stringify(stampAt(now));
  const ev = await openEvent(db, { subject: `setting:${SWEEP_KEY}`, actor: BRAIN, kind: "setting", changes: { [SWEEP_KEY]: JSON.parse(stamp) } });
  const r = await db.run(
    "INSERT INTO settings (tenant_id, key, value_json, updated_by) VALUES (?1, ?2, ?3, ?4)"
    + " ON CONFLICT (tenant_id, key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = datetime('now')"
    + " WHERE settings.tenant_id = ?1 AND settings.value_json < ?5",
    SWEEP_KEY, stamp, BRAIN.name, cutoff);
  if (!r.meta || r.meta.changes !== 1) { await closeEvent(db, ev, "refused", "another poll claimed this sweep"); return null; }
  await closeEvent(db, ev, "done");
  return sweepDormant(db, now);
}

const seen = (at) => {
  if (!at) return "never";
  const t = Date.parse(`${String(at).replace(" ", "T")}Z`);
  return Number.isFinite(t) && Date.now() - t <= ACTIVE_MINUTES * 60000 ? "active" : "idle";
};

/**
 * Every agent, with what it holds right now. A card's owner is matched to an agent by name. A dormant agent is left
 * out unless includeDormant, and then marked dormant. One that holds an open card or an open ask is never hidden,
 * whatever dormant_at says.
 */
const MOVED = { done: "finished", progress: "started", staging: "built, ready for release", needs: "asked you about", parked: "parked", pending: "pended", backlog: "moved to Backlog", queued: "put in Ready", inbox: "sent to the Inbox" };

/**
 * Today so far (P113, the board's activity strip): every card filed, started, finished or moved today, newest
 * first, with who did it. Read from the events, so nothing is kept twice.
 */
export async function todayActivity(db, now = Date.now()) {
  const zone = await zoneOf(db);
  const midnight = new Date(startOfDay(zone, dayIn(zone, now))).toISOString().slice(0, 19).replace("T", " ");
  const rows = await db.all("SELECT id, card_id, at, kind, changes_json, actor, agent FROM events WHERE tenant_id = ?1 AND state = 'done' AND card_id IS NOT NULL"
    // Only filings and lane moves (P240, 16 Dec): the newest 300 of every create and update were read and the
    // moves picked out after, so as plain edits piled up the day's first moves fell out and the count went down.
    + " AND (kind = 'create' OR (kind = 'update' AND changes_json LIKE '%\"lane\":%')) AND at >= ?2 ORDER BY id DESC LIMIT 2000", midnight);
  if (!rows.length) return [];
  // Just the cards the rows name (P202): asking the events again for today's cards walked every event. D1 binds at
  // most 100 values, so the ids go 90 at a time.
  const ids = [...new Set(rows.map((r) => r.card_id))], titles = new Map();
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    for (const c of await db.all(`SELECT id, title FROM cards WHERE tenant_id = ?1 AND id IN (${part.map((_, k) => "?" + (k + 2)).join(", ")})`, ...part)) titles.set(c.id, c.title);
  }
  const out = [];
  for (const r of rows) {
    let ch = {}; try { ch = JSON.parse(r.changes_json || "{}"); } catch {}
    const what = r.kind === "create" ? "filed" : Array.isArray(ch.lane) ? MOVED[ch.lane[1]] : null;
    if (!what) continue;
    out.push({ at: r.at, card_id: r.card_id, card_title: titles.get(r.card_id) || null, what, who: r.agent || String(r.actor || "").replace(/^.* via /, "") });
  }
  return out;
}

/**
 * Agents talking to each other (P108, card c2c253d5): each line one agent addressed to another registered agent in the
 * last day, still open because the addressee has not written on that card since. Newest last.
 */
export async function agentTalk(db) {
  // One query (P142): it used to ask once per line whether the addressee had answered, one round trip after another,
  // and every board load waits on it.
  const rows = await db.all(
    // INDEXED BY (P205): with card_log_to_agent there too, SQLite took to walking every note instead.
    "SELECT l.id, l.card_id, l.at, l.agent, l.actor, l.to_agent, l.text, c.title AS card_title FROM card_log l INDEXED BY card_log_to"
    + " LEFT JOIN cards c ON c.tenant_id = ?1 AND c.id = l.card_id"
    + " WHERE l.tenant_id = ?1 AND l.kind = 'note' AND l.actor_kind = 'assistant'"
    + " AND l.to_agent IS NOT NULL AND l.at > datetime('now', '-1 day')"
    + " AND l.to_agent IN (SELECT name FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL)"
    + " AND NOT EXISTS (SELECT 1 FROM card_log a WHERE a.tenant_id = ?1 AND a.card_id = l.card_id AND a.id > l.id AND a.agent = l.to_agent)"
    + " ORDER BY l.id LIMIT 300");
  const open = [];
  for (const r of rows) {
    const from = r.agent || String(r.actor || "").replace(/^.* via /, "");
    if (from === r.to_agent) continue;
    open.push({ line_id: r.id, card_id: r.card_id, at: r.at, from, to: r.to_agent, text: String(r.text || "").slice(0, 300), card_title: r.card_title || null });
  }
  return open;
}

export async function listAgents(db, { includeDormant = false } = {}) {
  const rows = await db.all("SELECT a.*, CASE WHEN a.dormant_at IS NOT NULL"
    + " AND NOT EXISTS (SELECT 1 FROM cards c WHERE c.tenant_id = ?1 AND c.owner = a.name AND c.lane <> 'done')"
    + " AND NOT EXISTS (SELECT 1 FROM asks k WHERE k.tenant_id = ?1 AND k.agent = a.name AND k.state = 'open') THEN 1 ELSE 0 END AS hidden"
    + " FROM agents a WHERE a.tenant_id = ?1 AND a.removed_at IS NULL ORDER BY a.name");
  const agents = includeDormant ? rows : rows.filter((r) => !r.hidden);
  const held = (await db.all(`${WITH_ACTIVITY} WHERE tenant_id = ?1 AND lane IN ('progress', 'needs') AND owner IS NOT NULL`)).map(shapeCard);
  // Waiting on a person means what the person's queue shows (P103): a card in Needs you, or one with an ask in their
  // queue, whatever its lane. The same definition is used by My queue and the board.
  const asked = new Set((await listAsks(db)).map((a) => a.card_id));
  const owners = await db.all("SELECT id, owner, lane FROM cards WHERE tenant_id = ?1 AND owner IS NOT NULL AND lane <> 'done'");
  return agents.map((r) => {
    const mine = held.filter((c) => c.owner === r.name);
    return {
      ...shapeAgent(r), state: seen(r.last_seen_at), ...(includeDormant ? { dormant: !!r.hidden, dormant_since: r.hidden ? r.dormant_at : null } : {}),
      working: mine.filter((c) => c.lane === "progress").map((c) => ({ id: c.id, title: c.title, priority: c.priority, stalled: c.stalled })),
      waiting_on_a_person: owners.filter((c) => c.owner === r.name && (c.lane === "needs" || asked.has(c.id))).length,
    };
  });
}

/**
 * An agent says it is here, and gets everything it needs to start in one
 * answer: what people asked for, what it already holds, what is ready for its
 * roles, and (for a coordinator) the projects waiting for a plan.
 */
export async function checkIn(db, actor, name) {
  const who = requireActor(actor);
  const wanted = text(name, "agent", 120, { required: true });
  // A check-in alone does not bring a dormant agent back (card 02715d38): its next card write does (src/cards.js openEvent).
  const row = await agentByName(db, wanted);
  if (!row) throw new HttpError(404, `no agent named ${name}. If that is you, call register_agent first with your name, provider, account and roles`);
  await recorded(db, who, "agent", `agent:${row.name}`, { check_in: true },
    () => db.run("UPDATE agents SET last_seen_at = datetime('now') WHERE tenant_id = ?1 AND id = ?2", row.id));
  const agent = shapeAgent(await agentByName(db, row.name));
  const brief = (c) => ({ id: c.id, title: c.title, lane: c.lane, priority: c.priority, action: c.action, role: c.role, project_id: c.project_id, version: c.version, stalled: c.stalled });
  const open = (await db.all(`${WITH_ACTIVITY} WHERE tenant_id = ?1 AND lane IN ('progress', 'needs', 'staging', 'queued')`
    + ` ORDER BY CASE priority ${PRIORITIES.map((p, i) => `WHEN '${p}' THEN ${i}`).join(" ")} END, ord, updated_at DESC`)).map(shapeCard);
  const out = {
    agent,
    // How this workspace's people want things done. Read these before anything else, and recall before asking.
    standing: await standing(db),
    // Only instructions for this agent, unhandled; a coordinator also gets the ones nobody registered can take.
    inbox: await inbox(db, { agent: row.name, coordinator: /coordinat/i.test(row.roles_json || ""), since: row.last_seen_at || "" }),
    // Cards a person gave this agent that it has not started. Each is claimed now: there is no "seen, not started".
    assigned: open.filter((c) => c.owner === agent.name && c.lane === "queued").map(brief),
    holding: open.filter((c) => c.owner === agent.name && c.lane !== "queued").map(brief),
    ready: open.filter((c) => c.lane === "queued" && !c.owner && (!c.role || agent.roles.includes(c.role))).slice(0, 10).map(brief),
  };
  if (out.assigned.length) out.do_now = START_NOW;
  // The errors the Worker kept in the last day (P184), for whoever builds the Brain: when, where, and what was thrown.
  if (agent.roles.includes("Engineer")) { const errs = await recentErrors(db); if (errs.length) out.errors = errs; const no = await askRefusals(db); if (no.length) out.ask_refusals = no; }
  // Cards it holds in Working or Ready for release that nothing is moving: no open ask and nothing written for
  // STUCK_HOURS, or for IDLE_MINUTES when the card says it waits on a person (then it should be an ask).
  const asked = await openAskCards(db), people = await personNames(db);
  const waitable = await openCards(db);
  const mine = open.filter((c) => c.owner === agent.name && !asked.has(c.id) && isStuck(c, people, waitable));
  const shape = (c) => ({ ...brief(c), waiting: c.waiting || null, last_moved: lastMove(c), waits_on_a_person: namesPerson(c, people) });
  const release = mine.filter((c) => c.lane === "staging"), moving = mine.filter((c) => c.lane === "progress");
  if (release.length) { out.to_release = release.map(shape); out.do_now = [out.do_now, RELEASE_NOW].filter(Boolean).join(" "); }
  if (moving.length) { out.to_move = moving.map(shape); out.do_now = [out.do_now, MOVE_NOW].filter(Boolean).join(" "); }
  if (mine.some((c) => namesPerson(c, people))) out.do_now = [out.do_now, ASK_NOW].filter(Boolean).join(" ");
  // Long cards it holds whose summary is missing or old (the usage review of 25 Dec 2026, item 6). Told here, never in the log.
  const sums = await summariesDue(db, open.filter((c) => c.owner === agent.name));
  if (sums.length) { out.to_summarize = sums; out.do_now = [out.do_now, SUMMARY_NOW].filter(Boolean).join(" "); }
  // SOPs and runbooks it owns whose review day has come (P176). One owned by a person or nobody goes to coordinators.
  const lead = agent.roles.some((r) => /coordinat/i.test(r));
  const sessions = new Set((await db.all("SELECT name FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL")).map((a) => a.name));
  const review = (await dueForReview(db)).filter((k) => k.owner === agent.name || (lead && !sessions.has(k.owner)));
  if (review.length) { out.to_review = review; out.do_now = [out.do_now, REVIEW_NOW].filter(Boolean).join(" "); }
  // Parked and Backlog cards past their revisit day: the same cards the wake list counts for this agent (P183).
  const leads = (await db.all("SELECT name, roles_json FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL")).filter((a) => /coordinat/i.test(a.roles_json || "")).map((a) => a.name);
  const revisit = revisitWho(await revisitDue(db), leads, sessions).filter((r) => r.agent === agent.name);
  if (revisit.length) {
    out.to_revisit = revisit.map((r) => ({ id: r.card.id, title: r.card.title, lane: r.card.lane, owner: r.card.owner || null, review_on: r.card.review_on, waiting: r.card.waiting || null, action: r.card.action || null, version: r.card.version, why: r.why }));
    out.do_now = [out.do_now, REVISIT_NOW].filter(Boolean).join(" ");
  }
  // Nothing in hand: it takes the next card ready for its roles instead of waiting to be told.
  if (!out.assigned.length && !out.holding.some((c) => c.lane === "progress") && out.ready.length) out.do_now = [out.do_now, NEXT_NOW].filter(Boolean).join(" ");
  if (agent.roles.some((r) => /coordinat/i.test(r))) {
    out.projects_to_plan = (await db.all("SELECT id, title, brief, business, priority, due, version, plan_feedback, plan_feedback_by, plan_feedback_at FROM projects WHERE tenant_id = ?1 AND status = 'draft' AND (coordinator IS NULL OR coordinator = ?2) ORDER BY created_at", agent.name));
    // A plan the person sent back (P243): what they asked to change, beside the cards already proposed.
    for (const p of out.projects_to_plan) {
      if (!p.plan_feedback) { delete p.plan_feedback; delete p.plan_feedback_by; delete p.plan_feedback_at; continue; }
      p.proposed_cards = (await db.all("SELECT id, title, lane, owner, role, version FROM cards WHERE tenant_id = ?1 AND project_id = ?2 ORDER BY ord, created_at", p.id));
    }
    if (out.projects_to_plan.some((p) => p.plan_feedback)) out.do_now = [out.do_now, PLAN_BACK_NOW].filter(Boolean).join(" ");
    // What people filed and nobody has sorted. A coordinator gives each one an owner, or takes it.
    const filed = await db.all("SELECT id, title, detail, area, role, priority, version, created_at FROM cards WHERE tenant_id = ?1 AND lane = 'inbox' ORDER BY created_at");
    const loose = await misowned(db);
    if (loose.length) {
      out.to_reassign = loose.map((c) => ({ id: c.id, title: c.title, lane: c.lane, owner: c.owner, version: c.version }));
      out.do_now = [out.do_now, REASSIGN_NOW].filter(Boolean).join(" ");
    }
    if (filed.length) {
      // P181: on a capture card, the kinds people chose before for its trigger word.
      const caps = filed.filter((c) => c.area === CAPTURE_AREA);
      const before = caps.length ? await chosenBefore(db, caps.map((c) => ({ id: c.id, text: c.detail || c.title }))) : new Map();
      out.to_sort = filed.map((c) => ({ id: c.id, title: c.title, detail: (c.detail || "").slice(0, 600) || null, area: c.area || null, role: c.role || null, priority: c.priority, version: c.version, filed_at: c.created_at,
        ...(c.area === CAPTURE_AREA ? { set_kind: true } : {}), ...(before.has(c.id) ? { chosen_before: before.get(c.id) } : {}) }));
      out.do_now = [out.do_now, SORT_NOW, filed.some((c) => c.area === CAPTURE_AREA) ? KIND_NOW : ""].filter(Boolean).join(" ");
    }
  }
  return out;
}

/**
 * Who has something new waiting, for a watcher that nudges sessions. The board
 * cannot start an assistant, so a small program on the machine where the
 * sessions run asks this, and pokes each agent listed. An item is new for an
 * agent when it arrived after that agent last checked in: a person's reply or
 * instruction on a card it owns, or a card a person assigned to it. Checking
 * in clears the list. Instructions on cards nobody registered owns come back
 * under `unrouted`, for whichever agent coordinates.
 * No card text is returned: what the watcher types into a terminal must never
 * be something a card's author wrote.
 */
/** What an agent is told when cards sit assigned to it. The person only wants to hear from it when it needs them. */
export const START_NOW = "Claim every card in assigned now with update_card (lane progress, your next step in action) and start. Do not leave one in Ready because part of it waits on something: do the part that does not wait. The moment you need a person, call ask_person with the exact steps and keep going on the rest. Only if nothing at all can start, move it to parked with the reason in waiting and a review date.";
/** What a coordinator is told when the Inbox holds cards. A person filed them and is waiting for somebody to take them. */
export const KIND_NOW = "A to_sort card with set_kind true was sent with Auto from the capture box: read the words and call sort_capture with its kind (issue, todo, idea, feature, problem, business, personal, sop or runbook), with an owner where it is work. Where it has chosen_before, those are the kinds people picked for the same words: follow them unless the words say otherwise.";
export const PLAN_BACK_NOW = "The person sent a plan back: each project in projects_to_plan with plan_feedback says what they want changed. Change the plan to match it now: edit or drop the cards in proposed_cards with update_card (drop one by moving it to done with a log line saying the person removed it), then call propose_plan again with any new cards (an empty list is fine when changing the old ones was enough) and the agents on it. They approve it after that.";
export const SORT_NOW = "Sort every card in to_sort now. For each: give it an area, a role and a one line action, then either set owner to the agent who should do it and lane queued (it is told at once), or take it yourself with lane progress. If you cannot tell what is wanted, call ask_person on it with one precise question. Do not leave a card in the Inbox.";
/** What an agent is told about cards it holds in Ready for release that nothing is moving. */
export const RELEASE_NOW = "Move every card in to_release now. A card in Ready for release waits on exactly one thing, and you make that thing happen today. A person's test or a production approval: call ask_person (one approval per release, naming every pull request it ships and every card it closes), so it shows under Needs you. Another card: put that card's id and what you need from it in waiting, and say so on that card. Nothing: do the release or the deploy yourself and move the card on. Cards that ship together go in one ask. Never leave a card here saying it ships in the next release without the ask that starts that release.";
/** What an agent is told about Parked or Backlog cards past their revisit day (P183). */
export const REVISIT_NOW = "Look at every card in to_revisit now: its revisit day has come. why says whose it is: due (yours), no_owner (give it an owner or take it), overdue (two days past and its owner has not looked: write to the owner on the card, or put it to the person with ask_person). Whoever looks writes one line on the card: what changed, and either the next step (move it to Ready or Working) or a new review_on with the reason.";
/** What a coordinator is told when open cards are owned by a name nothing can reach. */
export const REASSIGN_NOW = "Fix every card in to_reassign now: its owner is not a registered agent or a person, so no nudge reaches it and it sits unseen. Set owner to the one registered agent that does that work (list_agents shows them, with their notes), keeping the lane; or, if no agent fits, clear owner, set lane queued and the role that should take it. Never put two names or a description in owner.";
/** Open cards whose owner is not a registered agent and not a person on the board. */
export async function misowned(db) {
  const agents = new Set((await db.all("SELECT name FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL")).map((a) => a.name.toLowerCase()));
  const people = new Set((await db.all("SELECT name, email FROM members WHERE tenant_id = ?1 AND removed_at IS NULL AND role <> 'assistant'"))
    .flatMap((m) => [m.name, m.email]).filter(Boolean).map((x) => String(x).toLowerCase()));
  return (await db.all("SELECT id, title, lane, owner, version, updated_at FROM cards WHERE tenant_id = ?1 AND lane IN ('queued', 'progress', 'staging', 'needs') AND owner IS NOT NULL ORDER BY updated_at"))
    .filter((c) => !agents.has(String(c.owner).toLowerCase()) && !people.has(String(c.owner).toLowerCase()));
}
/** What an agent with nothing in Working is told when cards wait for its roles. */
export const NEXT_NOW = "You hold nothing in Working. Take the first card in ready now: update_card with owner your name, lane progress and your next step in action, then start. Check in again when it is done or waiting on a person.";
/** What an agent is told about cards it holds in Working that nothing is moving. */
export const SUMMARY_NOW = "Write the summary of every card in to_summarize with update_card: what is done, what is next and what it waits on, in 1 to 4 short sentences. It is the first thing a person reads on a long card, and it replaces the old log for whoever picks the card up.";
export const MOVE_NOW = "Move every card in to_move now: do the next step and write what you did, or, if you cannot go on, say exactly why. If a person must act, call ask_person with the exact steps. If it waits on another card, put that card's id in waiting. If it will not move this week, park it with the reason and a review date.";
/** What an agent is told about SOPs and runbooks past their review day (P176). */
export const REVIEW_NOW = "Review each SOP or runbook in to_review now: read its steps against how the work is done today, then save it again with remember, kind and title the same and supersedes its id (change any step that is out of date). That is the review: the old version retires and the new one gets a new review day. If you cannot judge it, ask the person.";
/** What an agent is told when a card it holds says it waits on a person but asks them nothing. */
export const ASK_NOW = "A card marked waits_on_a_person says it waits on a person, in waiting or in its next step, but has no open ask, so that person never sees it. Call ask_person on it now with exactly what you need, or change waiting and the next step if it no longer waits on them.";
/** A card in Working or Ready for release with no open ask and nothing written for this long goes back to its owner. */
export const STUCK_HOURS = 4;
/** Kept for the board, which flags Ready for release at the same hour. */
export const RELEASE_STALE_HOURS = STUCK_HOURS;
export const personNames = async (db) => (await db.all("SELECT name, email FROM members WHERE tenant_id = ?1 AND removed_at IS NULL AND role <> 'assistant'"))
  .flatMap((m) => [m.name, String(m.email || "").split("@")[0]]).map((x) => String(x || "").trim().toLowerCase()).filter((x) => x.length >= 3);
const esc = (p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A card waits on a person when its waiting names them, or when its next step says it waits on them:
// "once Sam allows", "until Sam", "waiting on Sam", "Sam to", "Sam merges", "Sam must". A step that only
// mentions them in the past ("merged at Sam's yes") does not count. A line opening "Sam:" is addressed to them.
const WAIT_BEFORE = "(?:once|until|after|when|waiting on|waits on|wait for|waiting for|blocked on|blocked until|needs|pending)\\s+";
const WAIT_AFTER = "\\s+(?:to|must|needs to|has to|runs|approves|allows|merges|sets|decides|answers|confirms|says|accepts|types|clicks|presses|picks|chooses|tests|opens|signs|okays|reviews|replies|pastes|installs|creates|enters)\\b";
// "on Sam's go", "waiting for Sam's yes": the person's word is what it waits on.
const WAIT_WORD = "(?:on|for|awaiting|pending|needs|until|once|after)\\s+";
const WAIT_THEIRS = "'s\\s+(?:go|yes|ok|okay|approval|answer|reply|decision|confirmation|sign[- ]off|review|test|input)\\b";
// Waiting on the person's say, without naming them: "before seeking approval", "pending sign-off", "drafts for your
// review". On 13 Nov Codex finished four post and ad drafts, wrote them in the log and set its next step to "Review the
// drafts ... before seeking approval", so the card sat in Working and the person never saw the drafts.
const AWAITS_SAY = /\b(?:before seeking|seeking|to seek|request(?:ing)?|awaiting|pending|needs?|get(?:ting)?|for)\s+(?:the\s+|your\s+|final\s+|an?\s+)?(?:approval|sign[- ]off|go[- ]ahead)\b|\bdrafts?\b[^.\n]*\bfor\s+(?:the\s+|your\s+|final\s+)?review\b/i;
export const namesPerson = (c, people) => {
  const w = String(c.waiting || "").toLowerCase(), a = String(c.action || "").toLowerCase();
  if (AWAITS_SAY.test(a) || AWAITS_SAY.test(w)) return true;
  return people.some((p) => new RegExp("(^|[^a-z0-9])" + esc(p) + "($|[^a-z0-9])").test(w)
    || new RegExp("(^|[^a-z0-9])(" + WAIT_BEFORE + esc(p) + "($|[^a-z0-9])|" + esc(p) + WAIT_AFTER + "|" + WAIT_WORD + esc(p) + WAIT_THEIRS + ")").test(a)
    // A line that opens with the person's name and a colon is an instruction to them: "Sam: call the client".
    || new RegExp("(^|\\n)\\s*" + esc(p) + "\\s*:").test(a));
};
const isStuck = (c, people, open = { ids: [], refs: new Map() }) => (c.lane === "progress" || c.lane === "staging") && !waitsOnOpen(c, open)
  && lastMove(c) < staleBefore(namesPerson(c, people) ? IDLE_MINUTES : STUCK_HOURS * 60);
// A card whose waiting names another open card, by its id (or the first 8 or more characters of it) or by its ref
// ("gts-partner-studio"), waits on that card, and is not stuck or idle however quiet that card is: the card it waits
// on is nudged on its own. A wait on a finished card is over, so that card counts again (P175, card 7b867aa9).
const CARD_REF = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){0,3}(?:-[0-9a-f]{12})?\b/gi;
const refIn = (text, ref) => new RegExp("(^|[^a-z0-9-])" + ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|[^a-z0-9-])").test(text);
export const waitsOnOpen = (c, open) => {
  const w = String(c.waiting || "").toLowerCase();
  if (!w) return false;
  const own = String(c.ref || "").toLowerCase();
  if ([...w.matchAll(CARD_REF)].some((m) => open.ids.some((id) => id !== c.id && id.toLowerCase().startsWith(m[0])))) return true;
  return [...open.refs.entries()].some(([ref, id]) => id !== c.id && ref !== own && refIn(w, ref));
};
/** The open cards: every id, and each ref of four or more characters (lower case) with its card's id. */
export async function openCards(db) {
  const rows = await db.all("SELECT id, ref FROM cards WHERE tenant_id = ?1 AND lane <> 'done'");
  const refs = new Map();
  for (const r of rows) { const ref = String(r.ref || "").trim().toLowerCase(); if (ref.length >= 4) refs.set(ref, r.id); }
  return { ids: rows.map((r) => r.id), refs };
}
const stampOf = (d) => d.toISOString().slice(0, 19).replace("T", " ");
const staleBefore = (minutes) => stampOf(new Date(Date.now() - minutes * 60000));
const lastMove = (c) => [c.updated_at, c.last_log_at, c.last_activity_at].filter(Boolean).reduce((m, x) => (x > m ? x : m), "");
const openAskCards = async (db) => new Set((await db.all("SELECT DISTINCT card_id FROM asks WHERE tenant_id = ?1 AND state = 'open'")).map((r) => r.card_id));
/** An assigned card left in Ready for this long is brought up again, once an hour, until it is claimed. */
export const IDLE_MINUTES = 30;

// Parked and Backlog cards past their revisit day with nothing written since that day (P94, P95, P183).
async function revisitDue(db, now = new Date()) {
  const today = now.toISOString().slice(0, 10), twoDays = new Date(now.getTime() - 2 * 86400000).toISOString().slice(0, 10);
  const rows = await db.all(`${WITH_ACTIVITY} WHERE tenant_id = ?1 AND lane IN ('parked', 'backlog') AND review_on IS NOT NULL AND review_on <= ?2`, today);
  return rows.filter((c) => (c.last_log_at && c.last_log_at > c.updated_at ? c.last_log_at : c.updated_at) < c.review_on)
    .map((c) => ({ card: c, overdue: c.review_on <= twoDays }));
}
// Who each due card is for: its owner (due); the coordinators when it has no reachable owner (no_owner), or when it is
// two days past (overdue) and they are not the owner. `seen` holds the registered agents.
function revisitWho(due, leads, seen) {
  const out = [];
  for (const { card, overdue } of due) {
    if (!card.owner || !seen.has(card.owner)) { for (const name of leads) out.push({ agent: name, card, why: "no_owner" }); continue; }
    out.push({ agent: card.owner, card, why: "due" });
    if (overdue) for (const name of leads) if (name !== card.owner) out.push({ agent: name, card, why: "overdue" });
  }
  return out;
}

export async function wakeList(db) {
  const agents = await db.all("SELECT name, last_seen_at FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL ORDER BY name");
  const seen = new Map(agents.map((a) => [a.name, a.last_seen_at || ""]));
  const out = new Map(), unrouted = [];
  const add = (agent, item) => { if (!out.has(agent)) out.set(agent, []); out.get(agent).push(item); };
  // Unhandled instructions only (inbox() leaves out the handled ones). One for an agent counts until that agent
  // checks in after it. One for nobody counts until a coordinator checks in after it, since check_in hands it to them.
  const leadSeen = (await db.all("SELECT last_seen_at, roles_json FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL"))
    .filter((a) => /coordinat/i.test(a.roles_json || "")).reduce((m, a) => ((a.last_seen_at || "") > m ? a.last_seen_at : m), "");
  for (const i of await inbox(db, { limit: 200 })) {
    const item = { kind: "reply", card_id: i.card_id, at: i.at };
    if (!i.to) { if (i.at > leadSeen) unrouted.push(item); }
    else if (seen.has(i.to) && i.at > seen.get(i.to)) add(i.to, item);
  }
  const assigned = await db.all("SELECT id, owner, updated_at FROM cards WHERE tenant_id = ?1 AND lane = 'queued' AND owner IS NOT NULL");
  // A card the agent has seen and still not claimed is not forgotten: after IDLE_MINUTES it counts again, stamped
  // with the current hour, so whatever watches this list nudges once an hour until the card moves.
  const now = new Date(), stamp = (d) => d.toISOString().slice(0, 19).replace("T", " ");
  const idle = stamp(new Date(now.getTime() - IDLE_MINUTES * 60000)), hour = stamp(now).slice(0, 13) + ":00:00";
  for (const c of assigned) {
    if (!seen.has(c.owner)) continue;
    if (c.updated_at > seen.get(c.owner)) add(c.owner, { kind: "assigned", card_id: c.id, at: c.updated_at });
    else if (c.updated_at < idle) add(c.owner, { kind: "unclaimed", card_id: c.id, at: hour });
  }
  // The Inbox is the coordinators' to sort: a newly filed card counts for each of them at once, and an old one every hour.
  const leads = (await db.all("SELECT name, roles_json FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL")).filter((a) => /coordinat/i.test(a.roles_json || "")).map((a) => a.name);
  if (leads.length) {
    // A card of a project whose plan is not approved yet waits for the person, not for sorting (P102).
    for (const c of await db.all("SELECT id, created_at FROM cards WHERE tenant_id = ?1 AND lane = 'inbox' AND (project_id IS NULL OR project_id IN (SELECT id FROM projects WHERE tenant_id = ?1 AND status = 'active'))")) {
      for (const name of leads) {
        if (c.created_at > seen.get(name)) add(name, { kind: "filed", card_id: c.id, at: c.created_at });
        else if (c.created_at < idle) add(name, { kind: "unsorted", card_id: c.id, at: hour });
      }
    }
    // A project waiting for a plan is the coordinators' too, the same way: at once when filed, then every hour until
    // one proposes a plan. On 13 Nov a new project sat as a draft and no coordinator was told.
    for (const p of await db.all("SELECT id, COALESCE(plan_feedback_at, created_at) AS created_at, coordinator FROM projects WHERE tenant_id = ?1 AND status = 'draft'")) {
      for (const name of p.coordinator && leads.includes(p.coordinator) ? [p.coordinator] : leads) {
        if (p.created_at > seen.get(name)) add(name, { kind: "plan", project_id: p.id, at: p.created_at });
        else if (p.created_at < idle) add(name, { kind: "unplanned", project_id: p.id, at: hour });
      }
    }
  }
  // Working or Ready for release with nothing moving it goes back to its owner once in each four hour window it has not
  // checked in, until it moves. A card that says it waits on a person and asks nothing comes back every hour instead.
  const asked = await openAskCards(db), people = await personNames(db);
  const open = await openCards(db);
  const quarter = stamp(new Date(Math.floor(now.getTime() / (STUCK_HOURS * 3600000)) * STUCK_HOURS * 3600000));
  // A card that waits on a person is not news for its owner each hour: the daily unasked sweep puts it in the owner's
  // inbox once (src/unasked.js), and counting it here made "N new items" match the person's open asks (P175).
  for (const c of (await db.all(`${WITH_ACTIVITY} WHERE tenant_id = ?1 AND lane IN ('progress', 'staging') AND owner IS NOT NULL`))) {
    if (!seen.has(c.owner) || asked.has(c.id) || namesPerson(c, people) || !isStuck(c, people, open)) continue;
    if (seen.get(c.owner) < quarter) add(c.owner, { kind: c.lane === "staging" ? "release_stuck" : "work_stuck", card_id: c.id, at: quarter });
  }
  // A parked card's look-again day wakes its owner, once an hour, until something is written on it that day (P94).
  // Two days past it with nothing written, the coordinators are told too, so it is handled or put to the person.
  // A Backlog card with a revisit day works the same way (P95); one with no owner goes to the coordinators.
  // check_in lists the same cards under to_revisit (P183), so a nudge always leads to something to act on.
  const today = stamp(now).slice(0, 10);
  for (const r of revisitWho(await revisitDue(db, now), leads, seen)) if (seen.get(r.agent) < hour) add(r.agent, { kind: r.why === "overdue" ? "review_overdue" : "review_due", card_id: r.card.id, at: hour });
  // An SOP or runbook past its review day comes back to its owner session once an hour until a new version is saved;
  // one owned by a person or nobody goes to the coordinators once a day (P176).
  const dayStart = today + " 00:00:00";
  for (const k of await dueForReview(db, today)) {
    if (k.owner && seen.has(k.owner)) { if (seen.get(k.owner) < hour) add(k.owner, { kind: "sop_review", entry_id: k.id, at: hour }); }
    else for (const name of leads) if (seen.get(name) < dayStart) add(name, { kind: "sop_review", entry_id: k.id, at: dayStart });
  }
  // Cards owned by a name nothing can reach go to the coordinators, once an hour, until each has a real owner.
  if (leads.length) for (const c of await misowned(db)) for (const name of leads) if (seen.get(name) < hour) add(name, { kind: "misowned", card_id: c.id, at: hour });
  // An agent with nothing in Working and nothing assigned is told, once an hour, when cards wait for its roles.
  const roster = await db.all("SELECT name, roles_json FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL");
  const busy = new Set((await db.all("SELECT DISTINCT owner FROM cards WHERE tenant_id = ?1 AND lane IN ('progress', 'queued') AND owner IS NOT NULL")).map((r) => r.owner));
  const free = await db.all("SELECT id, role FROM cards WHERE tenant_id = ?1 AND lane = 'queued' AND owner IS NULL");
  for (const a of roster) {
    if (busy.has(a.name) || out.has(a.name) || (seen.get(a.name) || "") > idle) continue;
    const roles = (() => { try { return JSON.parse(a.roles_json || "[]"); } catch { return []; } })();
    const fit = free.find((c) => !c.role || roles.includes(c.role));
    if (fit) add(a.name, { kind: "ready_for_you", card_id: fit.id, at: hour });
  }
  return {
    agents: [...out.entries()].map(([agent, items]) => ({ agent, last_seen_at: seen.get(agent) || null, items, latest: items.reduce((m, x) => (x.at > m ? x.at : m), "") })),
    unrouted: { count: unrouted.length, latest: unrouted.reduce((m, x) => (x.at > m ? x.at : m), "") },
  };
}

// ---- projects

const shapeProject = (r) => r && ({
  id: r.id, title: r.title, brief: r.brief || null, business: r.business || null, status: r.status, priority: r.priority,
  due: r.due || null, version: r.version, created_at: r.created_at, updated_at: r.updated_at, updated_by: r.updated_by,
  approved_at: r.approved_at || null, approved_by: r.approved_by || null, coordinator: r.coordinator || null,
  plan_feedback: r.plan_feedback || null, plan_feedback_at: r.plan_feedback_at || null, plan_feedback_by: r.plan_feedback_by || null, planned_by: r.planned_by || null,
});
const projectRow = (db, id) => db.first("SELECT * FROM projects WHERE tenant_id = ?1 AND id = ?2", String(id || ""));

async function projectFields(db, input, { creating = false } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new HttpError(400, "send the fields as an object");
  const allowed = ["title", "brief", "business", "priority", "due", "status", "coordinator"];
  const unknown = Object.keys(input).filter((k) => !allowed.includes(k));
  if (unknown.length) throw new HttpError(400, `not a project field: ${unknown.join(", ")}`);
  const out = {};
  if ("title" in input || creating) out.title = text(input.title, "title", 200, { required: true });
  if ("brief" in input) out.brief = text(input.brief, "brief", 20000);
  if ("business" in input) {
    out.business = text(input.business, "business", 80);
    const known = (await getSettings(db)).businesses;
    if (out.business && known.length && !known.includes(out.business)) throw new HttpError(400, `business is one of ${known.join(", ")}`);
  }
  if ("priority" in input) { if (!PRIORITIES.includes(input.priority)) throw new HttpError(400, `priority is one of ${PRIORITIES.join(", ")}`); out.priority = input.priority; }
  if ("due" in input) { if (input.due === null || input.due === "") out.due = null; else if (!isDay(input.due)) throw new HttpError(400, "due is a day, as YYYY-MM-DD"); else out.due = input.due; }
  // The coordinator who plans it (P125). Empty means any coordinator.
  if ("coordinator" in input) {
    const name = input.coordinator === null ? "" : text(input.coordinator, "coordinator", 120);
    if (!name) out.coordinator = null;
    else {
      const a = await db.first("SELECT name, roles_json FROM agents WHERE tenant_id = ?1 AND name = ?2 AND removed_at IS NULL", name);
      if (!a) throw new HttpError(400, `no agent named ${name}`);
      let roles = []; try { roles = JSON.parse(a.roles_json || "[]"); } catch {}
      if (!roles.some((r) => /coordinat/i.test(r))) throw new HttpError(400, `${name} is not a coordinator: give it the Coordinator role first, or leave the coordinator empty`);
      out.coordinator = a.name;
    }
  }
  return out;
}

export async function createProject(db, actor, input) {
  const who = requireActor(actor);
  if (input && "status" in input) throw new HttpError(400, "a project starts as a draft");
  const f = await projectFields(db, input, { creating: true });
  const id = crypto.randomUUID();
  const cols = Object.entries(f);
  await recorded(db, who, "project", `project:${id}`, f, () => db.run(
    `INSERT INTO projects (tenant_id, id, updated_by${cols.map(([k]) => `, ${k}`).join("")}) VALUES (?1, ?2, ?3${cols.map((_, i) => `, ?${i + 4}`).join("")})`,
    id, who.name, ...cols.map(([, v]) => v)));
  return getProject(db, id);
}

/** A project with its cards, who is on it, and how far along it is. */
export async function getProject(db, id) {
  const row = await projectRow(db, id);
  if (!row) throw new HttpError(404, "no such project");
  const cards = (await db.all(`${WITH_ACTIVITY} WHERE tenant_id = ?1 AND project_id = ?2 ORDER BY ord, created_at`, row.id)).map(shapeCard);
  const on = await db.all("SELECT agent_id, role FROM project_agents WHERE tenant_id = ?1 AND project_id = ?2", row.id);
  const agents = await db.all("SELECT * FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL");
  return {
    ...shapeProject(row), cards,
    agents: on.map((o) => { const a = agents.find((x) => x.id === o.agent_id); return a ? { name: a.name, provider: a.provider, role: o.role || null } : null; }).filter(Boolean),
    progress: { total: cards.length, done: cards.filter((c) => c.lane === "done").length, needs_a_person: cards.filter((c) => c.lane === "needs").length, stalled: cards.filter((c) => c.stalled).length },
  };
}

export async function listProjects(db, { status } = {}) {
  if (status && !PROJECT_STATUS.includes(status)) throw new HttpError(400, `status is one of ${PROJECT_STATUS.join(", ")}`);
  const rows = status
    ? await db.all("SELECT * FROM projects WHERE tenant_id = ?1 AND status = ?2 ORDER BY created_at DESC", status)
    : await db.all("SELECT * FROM projects WHERE tenant_id = ?1 ORDER BY created_at DESC");
  const counts = await db.all("SELECT project_id, lane, COUNT(*) AS n FROM cards WHERE tenant_id = ?1 AND project_id IS NOT NULL GROUP BY project_id, lane");
  return rows.map((r) => {
    const mine = counts.filter((c) => c.project_id === r.id);
    return { ...shapeProject(r), progress: { total: mine.reduce((n, c) => n + c.n, 0), done: mine.filter((c) => c.lane === "done").reduce((n, c) => n + c.n, 0) } };
  });
}

/** Bump the version, only if nobody changed the project since `ifVersion`. The lock every project write goes through. */
async function bump(db, who, row, ifVersion, sets, binds) {
  if (!Number.isInteger(ifVersion)) throw new HttpError(400, "if_version is the version you read");
  const r = await db.run(
    `UPDATE projects SET ${sets.map((s, i) => `${s} = ?${i + 5}`).join(", ")}${sets.length ? ", " : ""}version = version + 1, updated_at = datetime('now'), updated_by = ?2`
    + " WHERE tenant_id = ?1 AND id = ?3 AND version = ?4", who.name, row.id, ifVersion, ...binds);
  if (!r.meta || r.meta.changes !== 1) throw new HttpError(409, "the project changed since you read it", { current: await getProject(db, row.id) });
}

export async function updateProject(db, actor, id, ifVersion, patch) {
  const who = requireActor(actor);
  const row = await projectRow(db, id);
  if (!row) throw new HttpError(404, "no such project");
  // with_open_cards is the person's word that the project is done although some of its cards are not (P124).
  const { with_open_cards: openOk, ...fields } = patch && typeof patch === "object" && !Array.isArray(patch) ? patch : {};
  if (patch && typeof patch === "object" && !Array.isArray(patch)) patch = fields;
  const f = await projectFields(db, patch);
  if (patch && "status" in patch) {
    // Finishing, parking and reopening. Starting a project is approve(), which only a person does.
    const ok = { done: ["active"], parked: ["draft", "proposed", "active"], active: ["done", "parked"] }[patch.status];
    if (!ok || !ok.includes(row.status) || (patch.status === "active" && !row.approved_at)) throw new HttpError(400, `a ${row.status} project cannot become ${patch.status} this way`);
    // An assistant closes a project only through its close-out card, which needs the person's approval.
    if (patch.status === "done" && who.kind === "assistant") throw new HttpError(400, "an assistant closes a project through its close-out card: when the last card is done the Brain files it; ask the person to approve closing there, then move it to done");
    if (patch.status === "done") {
      const open = (await db.first("SELECT COUNT(*) AS n FROM cards WHERE tenant_id = ?1 AND project_id = ?2 AND lane <> 'done'", row.id)).n;
      if (open && openOk !== true) throw new HttpError(400, `${open} ${open === 1 ? "card in this project is" : "cards in this project are"} still open: finish them or move them out first, or confirm completing it with them still open (with_open_cards)`);
    }
    f.status = patch.status;
  }
  if (!Object.keys(f).length) throw new HttpError(400, "nothing to change");
  await recorded(db, who, "project", `project:${row.id}`, f, () => bump(db, who, row, ifVersion, Object.keys(f), Object.values(f)));
  return getProject(db, row.id);
}

/**
 * An assistant's plan for a project: the cards, and who is on it. The cards
 * wait in the inbox and the project becomes 'proposed'. Nothing starts.
 */
export async function proposePlan(db, actor, id, ifVersion, plan) {
  const who = requireActor(actor);
  const row = await projectRow(db, id);
  if (!row) throw new HttpError(404, "no such project");
  if (row.status !== "draft" && row.status !== "proposed") throw new HttpError(400, `a ${row.status} project already has its plan`);
  // A plan sent back (P243) may be proposed again with no new cards, when changing the ones it has was enough.
  const revising = !!row.plan_feedback && !!(await db.first("SELECT id FROM cards WHERE tenant_id = ?1 AND project_id = ?2 LIMIT 1", row.id));
  if (!plan || !Array.isArray(plan.cards) || (!plan.cards.length && !revising) || plan.cards.length > 50) throw new HttpError(400, revising ? "cards: a list of up to 50 new cards" : "cards: a list of 1 to 50");
  const roles = (await getSettings(db)).roles;
  const cards = plan.cards.map((c, i) => {
    if (c && ("lane" in c || "project_id" in c)) throw new HttpError(400, `card ${i + 1}: the plan does not set lane or project_id`);
    let f;
    try { f = cleanFields({ ...c, lane: "inbox", project_id: row.id }, { creating: true }); } catch (e) { throw new HttpError(400, `card ${i + 1}: ${e.message}`); }
    if (f.role && !roles.includes(f.role)) throw new HttpError(400, `card ${i + 1}: not a role in this workspace: ${f.role}`);
    return f;
  });
  const team = [];
  for (const a of Array.isArray(plan.agents) ? plan.agents : []) {
    const agent = await agentByName(db, text(a && a.agent, "agent", 120, { required: true }));
    if (!agent) throw new HttpError(400, `no agent named ${a.agent}`);
    if (a.role && !roles.includes(a.role)) throw new HttpError(400, `not a role in this workspace: ${a.role}`);
    team.push({ id: agent.id, name: agent.name, role: a.role || null });
  }
  await recorded(db, who, "project", `project:${row.id}`, { plan: { cards: cards.map((c) => c.title), agents: team.map((t) => t.name) } }, async () => {
    await bump(db, who, row, ifVersion, ["status", "planned_by"], ["proposed", who.agent || row.planned_by || null]);
    for (const f of cards) await createCard(db, actor, f);
    // A revised plan names the whole team (P244): an agent it leaves out is taken off the project.
    if (revising && Array.isArray(plan.agents)) {
      for (const o of await db.all("SELECT agent_id FROM project_agents WHERE tenant_id = ?1 AND project_id = ?2", row.id)) {
        if (!team.some((t) => t.id === o.agent_id)) await db.run("DELETE FROM project_agents WHERE tenant_id = ?1 AND project_id = ?2 AND agent_id = ?3", row.id, o.agent_id);
      }
    }
    for (const t of team) {
      await db.run("INSERT INTO project_agents (tenant_id, project_id, agent_id, role) VALUES (?1, ?2, ?3, ?4)"
        + " ON CONFLICT (tenant_id, project_id, agent_id) DO UPDATE SET role = ?4", row.id, t.id, t.role);
    }
  });
  return getProject(db, row.id);
}

/**
 * A person sends a proposed plan back with what to change (P243). The project is a draft again with the request on
 * it, and goes back to the coordinator that proposed it, which changes the plan and proposes it again. Its proposed
 * cards stay where they are, for the coordinator to change or drop.
 */
export async function sendPlanBack(db, actor, id, ifVersion, feedback) {
  const who = requireActor(actor);
  if (who.kind !== "person") throw new HttpError(403, "only a person sends a plan back");
  const row = await projectRow(db, id);
  if (!row) throw new HttpError(404, "no such project");
  if (row.status !== "proposed") throw new HttpError(400, row.status === "draft" ? "this project has no plan to send back yet" : `a ${row.status} project's plan is already approved`);
  const said = typeof feedback === "string" ? feedback.trim() : "";
  if (!said) throw new HttpError(400, "say what to change in the plan");
  if (said.length > 4000) throw new HttpError(400, "what to change: 4000 characters at most");
  const lead = row.coordinator || (row.planned_by && (await agentByName(db, row.planned_by)) ? row.planned_by : null);
  const at = new Date().toISOString().replace("T", " ").slice(0, 19);
  await recorded(db, who, "project", `project:${row.id}`, { status: ["proposed", "draft"], plan_feedback: said, to: lead }, () =>
    bump(db, who, row, ifVersion, ["status", "plan_feedback", "plan_feedback_at", "plan_feedback_by", "coordinator"], ["draft", said, at, who.name, lead]));
  return getProject(db, row.id);
}

/** A person approves the plan: the project is active and its cards are released from the inbox to Ready. */
export async function approveProject(db, actor, id, ifVersion) {
  const who = requireActor(actor);
  if (who.kind !== "person") throw new HttpError(403, "only a person approves a project's plan");
  const row = await projectRow(db, id);
  if (!row) throw new HttpError(404, "no such project");
  if (row.status !== "proposed") throw new HttpError(400, row.status === "draft" ? "this project has no plan to approve yet" : `a ${row.status} project is already approved`);
  const waiting = await db.all("SELECT id FROM cards WHERE tenant_id = ?1 AND project_id = ?2 AND lane = 'inbox'", row.id);
  await recorded(db, who, "project", `project:${row.id}`, { status: ["proposed", "active"], cards_released: waiting.map((c) => c.id) }, async () => {
    await bump(db, who, row, ifVersion, ["status", "approved_at", "approved_by", "plan_feedback"], ["active", new Date().toISOString().replace("T", " ").slice(0, 19), who.name, null]);
    await db.run("UPDATE cards SET lane = 'queued', version = version + 1, updated_at = datetime('now'), updated_by = ?3, updated_by_kind = 'person'"
      + " WHERE tenant_id = ?1 AND project_id = ?2 AND lane = 'inbox'", row.id, who.name);
  });
  return getProject(db, row.id);
}

// Cards: list, read, create, change with if_version, and the append-only log.
//
// Every write is recorded in `events` BEFORE it happens, as 'started', and
// closed as 'done' or 'refused' after, so a write that never returns has
// already described itself. The actor is whatever the caller resolved from the
// session or token; nothing here reads an actor out of a request body.
import { likeTerm, searchWords } from "./db.js";

// The ids are what the database and the assistants use. What a person reads
// for each is in src/board.js: Inbox, Needs you, Working, Ready for release,
// Ready, Pending, Parked, Backlog, Done. Pending is a person's alone (src/pend.js).
export const LANES = ["inbox", "needs", "progress", "staging", "queued", "pending", "parked", "backlog", "done"];
export const PRIORITIES = ["urgent", "high", "normal", "low"];
/** A person filing the same title again within this many seconds gets the card already filed, not a copy. */
export const RETRY_SECONDS = 120;
/** A card in Working with nothing written on it for this long is stalled. */
export const STALL_HOURS = 24;
const REVIEW_DAYS = 30;

export class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

const TEXT = { area: 80, ref: 200, owner: 120, waiting: 300, title: 200, detail: 20000, action: 2000, summary: 2000, role: 80, project_id: 100, client: 120, theme: 40 };
// What a card is (P159, the second brain): a problem, a feature request, a to do, a ticket (alongside Syncro, which
// stays the ticket and billing record) or an idea. A card filed before types has none.
export const TYPES = ["problem", "feature", "todo", "ticket", "idea"];
const FIELDS = ["lane", "order", "links", "priority", "due", "review_on", "type", ...Object.keys(TEXT)];
const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const MAX_LINKS = 20;

/** The writable fields of a patch, checked. Unknown keys are refused, not dropped. */
export function cleanFields(input, { creating = false } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new HttpError(400, "send the fields as an object");
  const unknown = Object.keys(input).filter((k) => !FIELDS.includes(k));
  if (unknown.length) throw new HttpError(400, `not a card field: ${unknown.join(", ")}`);
  const out = {};
  for (const [k, max] of Object.entries(TEXT)) {
    if (!(k in input)) continue;
    const v = input[k];
    if (v === null || v === "") { if (k === "title") throw new HttpError(400, "a card needs a title"); out[k] = null; continue; }
    if (typeof v !== "string") throw new HttpError(400, `${k} is text`);
    if (v.length > max) throw new HttpError(400, `${k} is longer than ${max} characters`);
    out[k] = v;
  }
  if ("lane" in input) {
    if (!LANES.includes(input.lane)) throw new HttpError(400, `lane is one of ${LANES.join(", ")}`);
    out.lane = input.lane;
  }
  if ("type" in input) {
    if (input.type === null || input.type === "") out.type = null;
    else if (!TYPES.includes(input.type)) throw new HttpError(400, `type is one of ${TYPES.join(", ")}`);
    else out.type = input.type;
  }
  if ("priority" in input) {
    if (!PRIORITIES.includes(input.priority)) throw new HttpError(400, `priority is one of ${PRIORITIES.join(", ")}`);
    out.priority = input.priority;
  }
  for (const k of ["due", "review_on"]) {
    if (!(k in input)) continue;
    if (input[k] === null || input[k] === "") { out[k] = null; continue; }
    if (!isDay(input[k])) throw new HttpError(400, `${k} is a day, as YYYY-MM-DD`);
    out[k] = input[k];
  }
  if ("order" in input) {
    // A number from somebody else's payload: absent is not zero, and NaN is not a place.
    if (typeof input.order !== "number" || !Number.isFinite(input.order)) throw new HttpError(400, "order is a number");
    out.order = input.order;
  }
  if ("links" in input) {
    const links = input.links;
    if (!Array.isArray(links) || links.length > MAX_LINKS) throw new HttpError(400, `links is a list of at most ${MAX_LINKS}`);
    out.links = links.map((l) => {
      const label = l && typeof l.label === "string" ? l.label.slice(0, 120) : "";
      const url = l && typeof l.url === "string" ? l.url : "";
      if (!/^https?:\/\/\S{1,2000}$/i.test(url)) throw new HttpError(400, "every link needs an http or https url");
      return { label: label || url, url };
    });
  }
  if (creating) {
    if (!out.title) throw new HttpError(400, "a card needs a title");
    if (!out.lane) out.lane = "inbox";
  }
  return out;
}

/**
 * What a lane asks of a card, checked against the card as it would be after
 * the write. Working means somebody holds it and knows the next step, so two
 * assistants cannot both think a card is theirs and nobody has to guess what
 * "in progress" means. Parked means not now, and says why. A card already in
 * Working without these (from before the rule) can still have other fields
 * changed; it is the move into the lane, or clearing one of the two, that is refused.
 */
function lanesRules(after, fields) {
  const touches = (...keys) => keys.some((k) => k in fields);
  if (after.lane === "progress" && touches("lane", "owner", "action") && (!after.owner || !after.action)) {
    throw new HttpError(400, "a card in Working needs an owner and a next step (action)");
  }
  if (after.lane === "parked" && touches("lane", "waiting") && !after.waiting) {
    throw new HttpError(400, "a parked card says why in waiting");
  }
  if (after.lane === "parked" && "lane" in fields && !after.review_on) {
    fields.review_on = new Date(Date.now() + REVIEW_DAYS * 86400000).toISOString().slice(0, 10);
  }
}

/**
 * A card reaches Needs you through ask_person, which puts the exact steps or
 * options in front of the person. An assistant that only moves the card there
 * leaves them a card with nothing to act on, so that move is refused unless an
 * ask is already open on the card. A person may put any card on their own list.
 */
export const NEEDS_AN_ASK = "a card goes to Needs you through ask_person, which carries the exact steps or options for the person. Call ask_person on this card instead of moving it yourself. If you have no ask_person tool, your connector is out of date: write that on the card with add_log so the person reconnects it.";
async function needsGate(db, who, cardId, before, fields) {
  // Leaving Needs (P91): a session moves a card on only once nothing on it waits for the person, or the person's
  // queue keeps a question the card has moved past. Done is allowed: the sweep withdraws what a closed card leaves.
  if (who.kind === "assistant" && before && before.lane === "needs" && fields.lane && fields.lane !== "needs" && fields.lane !== "done") {
    const left = await db.first("SELECT COUNT(*) AS n FROM asks WHERE tenant_id = ?1 AND card_id = ?2 AND state = 'open'", cardId);
    if (left && left.n) throw new HttpError(400, `an ask on this card is still open, so it stays in Needs. If the person answered another way (in chat, on a call), withdraw_ask it with what they said; if it is no longer needed, withdraw_ask it with why. The card then moves on by itself.`);
  }
  if (who.kind !== "assistant" || fields.lane !== "needs" || (before && before.lane === "needs")) return;
  const open = cardId ? await db.first("SELECT COUNT(*) AS n FROM asks WHERE tenant_id = ?1 AND card_id = ?2 AND state = 'open'", cardId) : null;
  if (!open || !open.n) throw new HttpError(400, NEEDS_AN_ASK);
}

const COLUMN = { order: "ord", links: "links_json" };
const toColumn = (k, v) => [COLUMN[k] || k, k === "links" ? JSON.stringify(v) : v];

export function shapeCard(row) {
  if (!row) return null;
  let links = [];
  try { links = JSON.parse(row.links_json || "[]"); } catch { links = []; }
  return {
    id: row.id, lane: row.lane, order: row.ord, area: row.area, ref: row.ref, owner: row.owner,
    waiting: row.waiting, title: row.title, detail: row.detail, action: row.action, summary: row.summary,
    priority: row.priority || "normal", due: row.due || null, review_on: row.review_on || null,
    project_id: row.project_id || null, role: row.role || null, client: row.client || null, type: row.type || null,
    ...(row.theme ? { theme: row.theme } : {}), links, version: row.version, created_at: row.created_at, updated_at: row.updated_at, updated_by: row.updated_by,
    updated_by_kind: row.updated_by_kind || null,
    ...(row.lane === "done" ? { done_at: row.done_at || row.updated_at, done_by: row.done_by || null } : {}),
    ...(row.lane === "pending" ? { pend_until: row.pend_until || null, pend_from: row.pend_from || null, pend_by: row.pend_by || null } : {}),
    ...activity(row),
  };
}

// The last time anything was written on the card: a field changed or a log
// line added. Times are UTC, "YYYY-MM-DD HH:MM:SS", so the later string is the later time.
function activity(row) {
  const last = row.last_log_at && row.last_log_at > row.updated_at ? row.last_log_at : row.updated_at;
  const at = Date.parse(`${String(last).replace(" ", "T")}Z`);
  const stalled = row.lane === "progress" && Number.isFinite(at) && Date.now() - at > STALL_HOURS * 3600000;
  return { last_activity_at: last, stalled };
}
// For a card in Done: the change that last put it there, read from events. A card imported straight into Done has none.
const DONE_EVENT = "SELECT %s FROM events e WHERE e.tenant_id = ?1 AND e.card_id = cards.id AND e.state = 'done'"
  + " AND (json_extract(e.changes_json, '$.lane[1]') = 'done' OR (e.kind = 'create' AND json_extract(e.changes_json, '$.lane') = 'done'))"
  + " ORDER BY e.id DESC LIMIT 1";
export const WITH_ACTIVITY = "SELECT *, (SELECT MAX(l.at) FROM card_log l WHERE l.tenant_id = ?1 AND l.card_id = cards.id) AS last_log_at,"
  + ` CASE WHEN lane = 'done' THEN (${DONE_EVENT.replace("%s", "e.at")}) END AS done_at,`
  + ` CASE WHEN lane = 'done' THEN (${DONE_EVENT.replace("%s", "e.actor")}) END AS done_by FROM cards`;

/**
 * Who is writing. A name, or { name, kind } where kind is 'person' or
 * 'assistant'. A bare name records no kind, which is what an import does.
 */
export const requireActor = (actor) => {
  const name = typeof actor === "string" ? actor : actor && actor.name;
  if (typeof name !== "string" || !name.trim()) throw new HttpError(401, "no actor: every write is made by somebody");
  const kind = actor && (actor.kind === "person" || actor.kind === "assistant") ? actor.kind : null;
  // The registered agent an assistant says it is, already checked by the caller. Several agents can share one actor.
  const agent = kind === "assistant" && typeof actor.agent === "string" && actor.agent ? actor.agent : null;
  return { name: name.trim().slice(0, 200), kind, agent };
};

// D1 refuses a statement over 100 KB, and a backup file holds one statement for each row. A history row longer than that
// would save, and then stop the whole file from being read back. So a very long change keeps the start of each text.
const EVENT_BYTES = 90000, sizeOf = (json) => new TextEncoder().encode(json).length + (json.match(/'/g) || []).length;
export function changesJson(changes) {
  let json = JSON.stringify(changes || {});
  for (const keep of [8000, 2000, 200]) {
    if (sizeOf(json) <= EVENT_BYTES) break;
    json = JSON.stringify(changes, (k, v) => (typeof v === "string" && v.length > keep ? `${v.slice(0, keep).toWellFormed()} [cut here: ${v.length} characters were too long for the history]` : v));
  }
  return json;
}

export async function openEvent(db, { cardId = null, subject = null, actor, kind, changes }) {
  // Writing on a card is work: a dormant agent that does it is back at once (card 02715d38).
  if (cardId && actor.agent) await wakeAgent(db, actor, actor.agent, "card write");
  const r = await db.run(
    "INSERT INTO events (tenant_id, card_id, actor, actor_kind, kind, changes_json, state, subject, agent) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'started', ?7, ?8)",
    cardId, actor.name, actor.kind, kind, changesJson(changes), subject, actor.agent || null,
  );
  return r.meta.last_row_id;
}
export const closeEvent = (db, id, state, why = null) =>
  db.run("UPDATE events SET state = ?2, why = ?3 WHERE tenant_id = ?1 AND id = ?4", state, why, id);

/**
 * A dormant or retired agent comes back at once when it checks in or registers, is given a card, or is sent a line.
 * Retired is removed_at with dormant_at kept (src/work.js sweepDormant); an agent an owner removed has no dormant_at
 * and stays removed. Recorded as an agent event; returns whether it was asleep.
 */
export async function wakeAgent(db, who, name, why) {
  const row = name ? await db.first("SELECT id, name, removed_at FROM agents WHERE tenant_id = ?1 AND name = ?2 AND dormant_at IS NOT NULL", String(name)) : null;
  if (!row) return false;
  const ev = await openEvent(db, { subject: `agent:${row.name}`, actor: who, kind: "agent", changes: { back: why, was: row.removed_at ? "retired" : "dormant" } });
  const r = await db.run("UPDATE agents SET dormant_at = NULL, removed_at = NULL WHERE tenant_id = ?1 AND id = ?2 AND dormant_at IS NOT NULL", row.id);
  await closeEvent(db, ev, r.meta && r.meta.changes === 1 ? "done" : "refused", r.meta && r.meta.changes === 1 ? null : "already back");
  return true;
}

// A project's cards wait for a person to approve its plan: none of them enters
// Working before that, and a card can only name a project that exists.
/**
 * An owner is somebody the board can reach: a registered agent, or a person on
 * this board (by name or email). A description, two names joined, or a name
 * that never registered is refused, because nothing can nudge it and the card
 * would sit unseen. The answer lists the agents to choose from.
 */
export async function ownerGate(db, who, fields) {
  if (!("owner" in fields) || !fields.owner || who.kind !== "assistant") return;
  const want = String(fields.owner).trim().toLowerCase();
  // A retired agent counts: being given a card brings it back (wakeAgent).
  const agents = await db.all("SELECT name, removed_at FROM agents WHERE tenant_id = ?1 AND (removed_at IS NULL OR dormant_at IS NOT NULL) ORDER BY name");
  if (agents.some((a) => a.name.toLowerCase() === want)) { fields.owner = agents.find((a) => a.name.toLowerCase() === want).name; return; }
  const people = await db.all("SELECT name, email FROM members WHERE tenant_id = ?1 AND removed_at IS NULL AND role <> 'assistant'");
  if (people.some((m) => String(m.email || "").toLowerCase() === want || String(m.name || "").toLowerCase() === want)) return;
  throw new HttpError(400, `owner must be one registered agent or a person on this board, not "${fields.owner}". Agents: ${agents.filter((a) => !a.removed_at).map((a) => a.name).join(", ") || "none yet"}. An agent that is not listed registers first with register_agent.`);
}

// A card's client is one enrolled from the CRM (src/clients.js), by its key. Anything else is refused with the list.
export async function clientGate(db, fields) {
  if (!fields.client) return;
  const want = String(fields.client).trim().toLowerCase();
  const all = await db.all("SELECT key FROM clients WHERE tenant_id = ?1 ORDER BY key");
  const hit = all.find((c) => c.key === want);
  if (hit) { fields.client = hit.key; return; }
  throw new HttpError(400, `"${fields.client}" is not an enrolled client. Clients: ${all.map((c) => c.key).join(", ") || "none yet; a connected CRM or an owner sends them"}.`);
}

async function projectGate(db, after, fields) {
  if (!after.project_id) return;
  if (!("project_id" in fields) && !("lane" in fields)) return;
  const p = await db.first("SELECT status FROM projects WHERE tenant_id = ?1 AND id = ?2", after.project_id);
  if (!p) throw new HttpError(400, "no such project");
  if (after.lane === "progress" && "lane" in fields && p.status !== "active") {
    throw new HttpError(400, "this card's project plan is not approved yet, so it cannot start");
  }
}

// A person cannot start an assistant's work for it. When a person puts a card
// in Working with an assistant as its owner, the card goes to Ready, assigned,
// and waits there until that assistant claims it. Otherwise the board would say
// "Working" about a card nobody has even seen.
async function assignNotStart(db, who, after, fields) {
  if (who.kind !== "person" || fields.lane !== "progress" || !after.owner) return null;
  const agent = await db.first("SELECT name FROM agents WHERE tenant_id = ?1 AND name = ?2 AND (removed_at IS NULL OR dormant_at IS NOT NULL)", after.owner);
  if (!agent) return null;
  fields.lane = "queued";
  return `${agent.name} has to pick this up itself, so it is in Ready, assigned to ${agent.name}. It moves to Working when ${agent.name} claims it.`;
}

/** Which cards wait on an assistant that has not started them, and whether that assistant has been here since. */
async function withPickup(db, cards) {
  const waiting = cards.filter((c) => c.lane === "queued" && c.owner);
  if (!waiting.length) return cards;
  const agents = new Map((await db.all("SELECT name, last_seen_at FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL")).map((a) => [a.name, a.last_seen_at]));
  for (const c of waiting) {
    if (!agents.has(c.owner)) continue;
    const seen = agents.get(c.owner);
    c.pickup = { assigned_to: c.owner, seen_since_assigned: !!seen && seen > c.updated_at, agent_last_seen_at: seen || null };
  }
  return cards;
}

// A card by its id, or by the start of it: people and assistants quote the first 8 characters
// of an id ("d8aa8ce8"). A start that fits more than one card is refused with the candidates.
async function cardRow(db, id) {
  const exact = await db.first(`${WITH_ACTIVITY} WHERE tenant_id = ?1 AND id = ?2`, id);
  if (exact || !/^[0-9a-f]{6,35}$/i.test(id)) return exact;
  const rows = await db.all(`${WITH_ACTIVITY} WHERE tenant_id = ?1 AND id LIKE ?2 LIMIT 6`, `${id.toLowerCase()}%`);
  if (rows.length > 1) throw new HttpError(409, `more than one card starts with ${id}: ${rows.map((r) => `${r.id} (${r.title})`).join("; ")}. Use the full id.`);
  return rows[0] || null;
}

// By lane, then priority, then position.
const BOARD_ORDER = ` ORDER BY CASE lane ${LANES.map((l, i) => `WHEN '${l}' THEN ${i}`).join(" ")} END,`
  // Done is newest first by when it got there, so a card closed by mistake is at the top.
  + ` CASE WHEN lane = 'done' THEN COALESCE(done_at, updated_at) END DESC,`
  + ` CASE priority ${PRIORITIES.map((p, i) => `WHEN '${p}' THEN ${i}`).join(" ")} END, ord, updated_at DESC`;

/** The board, or part of it, in that order. */
export async function listCards(db, { lane, area, owner, client, type, q, priority, stalled, limit = 500 } = {}) {
  const where = ["tenant_id = ?1"];
  const binds = [];
  const add = (sql, v) => { binds.push(v); where.push(sql.replace("?", `?${binds.length + 1}`)); };
  if (lane) { if (!LANES.includes(lane)) throw new HttpError(400, `lane is one of ${LANES.join(", ")}`); add("lane = ?", lane); }
  if (priority) { if (!PRIORITIES.includes(priority)) throw new HttpError(400, `priority is one of ${PRIORITIES.join(", ")}`); add("priority = ?", priority); }
  if (area) add("area = ?", area);
  if (owner) add("owner = ?", owner);
  if (client) add("client = ?", String(client).toLowerCase());
  if (type) { if (!TYPES.includes(type)) throw new HttpError(400, `type is one of ${TYPES.join(", ")}`); add("type = ?", type); }
  if (q) {
    // Every word has to be in the title, summary, detail or ref; one bound value per word, read by all four LIKEs,
    // each within D1's 50 bytes (src/db.js). % and _ in the search are literal.
    for (const w of searchWords(q)) {
      binds.push(likeTerm(w));
      const p = `?${binds.length + 1}`;
      where.push("(" + ["title", "summary", "detail", "ref"].map((c) => `${c} LIKE ${p} ESCAPE '\\'`).join(" OR ") + ")");
    }
  }
  const n = Math.min(Math.max(Number.isInteger(limit) ? limit : 500, 1), 1000);
  const rows = await db.all(`${WITH_ACTIVITY} WHERE ${where.join(" AND ")}${BOARD_ORDER} LIMIT ${n}`, ...binds);
  const cards = await withPickup(db, rows.map(shapeCard));
  return stalled === true || stalled === "true" || stalled === "1" ? cards.filter((c) => c.stalled) : cards;
}

const shapeLine = (l) => ({ id: l.id, at: l.at, text: l.text, actor: l.actor, actor_kind: l.actor_kind || null, kind: l.kind, ...(l.to_agent ? { to: l.to_agent } : {}) });

/** One card with its whole log and its recent events. */
/** A card with this many log lines is long, and its summary is due when this many came after it was written. */
export const LONG_LOG = 25;
/** Where a long card's summary stands: how many updates came after it was last written. Null for a card that is not long. */
export async function summaryState(db, id, log, summary) {
  if (log.length < LONG_LOG) return null;
  const at = summary ? ((await db.first("SELECT MAX(at) AS at FROM events WHERE tenant_id = ?1 AND card_id = ?2 AND kind IN ('create', 'update', 'import') AND state = 'done' AND changes_json LIKE '%\"summary\":%'", id)) || {}).at : null;
  const since = at ? log.filter((l) => l.at > at).length : log.length;
  return { written_at: at || null, updates_since: since, due: since >= LONG_LOG };
}
/** The long cards an agent holds whose summary is due, longest first. */
export async function summariesDue(db, cards) {
  if (!cards.length) return [];
  const ids = cards.slice(0, 90).map((c) => c.id);
  const long = await db.all(`SELECT card_id, COUNT(*) AS n FROM card_log WHERE tenant_id = ?1 AND card_id IN (${ids.map((_, i) => `?${i + 2}`).join(", ")}) GROUP BY card_id HAVING COUNT(*) >= ${LONG_LOG} ORDER BY n DESC`, ...ids);
  const out = [];
  for (const { card_id } of long) {
    const c = cards.find((x) => x.id === card_id);
    const s = await summaryState(db, card_id, await db.all("SELECT at FROM card_log WHERE tenant_id = ?1 AND card_id = ?2", card_id), c.summary);
    if (s && s.due) out.push({ id: c.id, title: c.title, version: c.version, summary_written_at: s.written_at, updates_since: s.updates_since });
  }
  return out;
}

export async function getCard(db, id) {
  const row = await cardRow(db, String(id || ""));
  if (!row) throw new HttpError(404, "no such card");
  const log = await db.all("SELECT id, at, text, actor, actor_kind, kind, to_agent FROM card_log WHERE tenant_id = ?1 AND card_id = ?2 ORDER BY at, id", row.id);
  // +id (P201): the same order, but SQLite searches this card through events_card rather than walking events_newest
  // backwards through every event in the workspace until 20 are this card's.
  const events = await db.all(
    "SELECT at, actor, kind, changes_json, state FROM events WHERE tenant_id = ?1 AND card_id = ?2 ORDER BY +id DESC LIMIT 20", row.id,
  );
  const state = await summaryState(db, row.id, log, row.summary);
  return {
    ...(await withPickup(db, [shapeCard(row)]))[0],
    ...(state ? { summary_state: state } : {}),
    log: log.map(shapeLine),
    events: events.map((e) => ({ at: e.at, actor: e.actor, kind: e.kind, state: e.state, changes: JSON.parse(e.changes_json || "{}") })),
  };
}

/** A new card. `id` only for an import, which keeps the source's ids. */
// One area, one spelling (P122, audit item 9): a new or changed area that differs from one in use only by case, spaces
// or punctuation takes the spelling most cards use. A truly new area is kept as typed.
export const areaKey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
async function areaSpelling(db, fields) {
  if (!fields.area) return;
  const k = areaKey(fields.area);
  if (!k) return;
  const rows = await db.all("SELECT area, COUNT(*) AS n FROM cards WHERE tenant_id = ?1 AND area IS NOT NULL GROUP BY area ORDER BY n DESC, area");
  const hit = rows.find((r) => areaKey(r.area) === k);
  if (hit) fields.area = hit.area;
}
// P222: a board problem filed with nobody named goes to whoever closed the last one, if that agent is still on the
// board, instead of sitting in every Engineer's ready list.
export async function boardFixer(db, fields) {
  if (fields.type !== "problem" || areaKey(fields.area || "") !== areaKey("Board")) return;
  const last = await db.first("SELECT owner FROM cards WHERE tenant_id = ?1 AND lane = 'done' AND type = 'problem' AND area = 'Board'"
    + " AND owner IN (SELECT name FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL) ORDER BY updated_at DESC LIMIT 1");
  if (last) fields.owner = last.owner;
  return fields.owner || null;
}
export async function createCard(db, actor, input, { id = null, kind = "create", rules = true } = {}) {
  const who = requireActor(actor);
  const fields = cleanFields(input, { creating: true });
  if (rules && fields.lane === "pending") throw new HttpError(400, PEND_ONLY);
  if (rules) parkGate(who, fields, fields);
  const notice = rules ? await assignNotStart(db, who, fields, fields) : null;
  // An import keeps the source board as it was, whatever lane its cards were in.
  if (rules) lanesRules(fields, fields);
  if (rules) await needsGate(db, who, null, null, fields);
  if (rules) await ownerGate(db, who, fields);
  if (rules && !fields.owner) await boardFixer(db, fields);
  await projectGate(db, fields, fields);
  await clientGate(db, fields);
  await areaSpelling(db, fields);
  // The same person filing the same title again within two minutes is a retry (a slow answer, a second click),
  // not a second request: the card already filed comes back instead of a copy.
  if (rules && !id && who.kind === "person") {
    const again = await db.first("SELECT id FROM cards WHERE tenant_id = ?1 AND updated_by = ?2 AND title = ?3 AND created_at > datetime('now', ?4) ORDER BY created_at LIMIT 1",
      who.name, fields.title, `-${RETRY_SECONDS} seconds`);
    if (again) return { ...(await getCard(db, again.id)), notice: "Already filed: this is the card from a moment ago." };
  }
  const cardId = id ? String(id).slice(0, 100) : crypto.randomUUID();
  const ev = await openEvent(db, { cardId, actor: who, kind, changes: fields });
  const cols = Object.entries(fields).map(([k, v]) => toColumn(k, v));
  try {
    await db.run(
      `INSERT INTO cards (tenant_id, id, updated_by, updated_by_kind, ${cols.map(([c]) => c).join(", ")})`
      + ` VALUES (?1, ?2, ?3, ?4, ${cols.map((_, i) => `?${i + 5}`).join(", ")})`,
      cardId, who.name, who.kind, ...cols.map(([, v]) => v),
    );
  } catch (e) {
    const exists = /UNIQUE|PRIMARY KEY|constraint/i.test(String(e && e.message));
    await closeEvent(db, ev, "refused", exists ? "a card with that id exists" : String(e && e.message).slice(0, 200));
    if (exists) throw new HttpError(409, "a card with that id exists");
    throw e;
  }
  await closeEvent(db, ev, "done");
  if (fields.owner) await wakeAgent(db, who, fields.owner, "assigned");
  const made = await getCard(db, cardId);
  return notice ? { ...made, notice } : made;
}

/** Change fields, only if nobody changed the card since `ifVersion`. */
// personTodo (P177 only): a capture a coordinator sorted as the person's own to do lands in Needs you as that to do.
// It is their list, not a question, so no ask is needed. Nothing else passes it.
export async function updateCard(db, actor, id, ifVersion, patch, { personTodo = false, keepAway = false } = {}) {
  const who = requireActor(actor);
  if (!Number.isInteger(ifVersion)) throw new HttpError(400, "if_version is the version you read");
  const fields = cleanFields(patch);
  if (!Object.keys(fields).length) throw new HttpError(400, "nothing to change");
  const row = await cardRow(db, String(id || ""));
  if (!row) throw new HttpError(404, "no such card");
  const now = shapeCard(row);
  pendGate(who, now, fields);
  parkGate(who, { ...now, ...fields }, fields);
  const notice = await assignNotStart(db, who, { ...now, ...fields }, fields);
  lanesRules({ ...now, ...fields }, fields);
  if (!(personTodo && fields.type === "todo" && fields.lane === "needs" && !fields.owner)) await needsGate(db, who, row.id, now, fields);
  await ownerGate(db, who, fields);
  await projectGate(db, { ...now, ...fields }, fields);
  await clientGate(db, fields);
  await areaSpelling(db, fields);
  await closeOutGate(db, who, { ...now, id: row.id }, fields);
  await waitGate(db, who, { ...now, ...fields }, fields, row.id);
  const changes = Object.fromEntries(Object.entries(fields)
    .filter(([k, v]) => JSON.stringify(now[k] ?? null) !== JSON.stringify(v ?? null))
    .map(([k, v]) => [k, [now[k] ?? null, v]]));
  const ev = await openEvent(db, { cardId: row.id, actor: who, kind: "update", changes });
  const cols = Object.entries(fields).map(([k, v]) => toColumn(k, v));
  // A person moving a card out of Pending brings it back early: it no longer comes back by itself.
  if (now.lane === "pending" && "lane" in fields && fields.lane !== "pending") cols.push(["pend_until", null], ["pend_from", null], ["pend_by", null]);
  const r = await db.run(
    `UPDATE cards SET ${cols.map(([c], i) => `${c} = ?${i + 6}`).join(", ")}, version = version + 1,`
    + " updated_at = datetime('now'), updated_by = ?2, updated_by_kind = ?5 WHERE tenant_id = ?1 AND id = ?3 AND version = ?4",
    who.name, row.id, ifVersion, who.kind, ...cols.map(([, v]) => v),
  );
  if (!r.meta || r.meta.changes !== 1) {
    await closeEvent(db, ev, "refused", "stale version");
    throw new HttpError(409, "the card changed since you read it", { current: await getCard(db, row.id) });
  }
  await closeEvent(db, ev, "done");
  if ((now.lane === "pending" || fields.lane === "needs") && "lane" in fields && fields.lane !== "pending" && who.kind === "person") await db.run("UPDATE asks SET not_before = NULL, browser_until = NULL WHERE tenant_id = ?1 AND card_id = ?2 AND state = 'open' AND (not_before IS NOT NULL OR browser_until IS NOT NULL)", row.id);
  // Moving a card to Needs you by hand gives back every ask the person had sent back on it. A new ask on the card, or
  // the Brain tidying lanes, does not: those left a sent-back ask in the queue with no answer (card 27f553b8).
  if (fields.lane === "needs" && !keepAway && who.name !== "Brain") await db.run("UPDATE asks SET returned_log = (SELECT MAX(id) FROM card_log WHERE tenant_id = ?1 AND card_id = ?2) WHERE tenant_id = ?1 AND card_id = ?2 AND state = 'open'", row.id);
  if (changes.owner && changes.owner[1]) await wakeAgent(db, who, changes.owner[1], "assigned");
  if (changes.lane && changes.lane[1] === "done" && row.project_id) await afterProjectCardDone(db, who, { ...now, ...fields, id: row.id });
  const saved = await getCard(db, row.id);
  return notice ? { ...saved, notice } : saved;
}

// Parked is not a resting place (the owner, 19 Nov: "nothing parked or working or ready unless a session is on it").
// An assistant parks a card only for an outside wait (mail in transit, a client to sign, Google indexing): waiting
// says what and gives a date, and review_on is at most PARK_DAYS out (that day when none is given). Ideas for later
// go to Backlog, which has no such rule. A person may park anything for as long as they like.
export const PARK_DAYS = 3;
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DATED = new RegExp(`\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}\\s+${MONTH}(?![a-z])|\\b${MONTH}\\s+\\d{1,2}\\b|\\b\\d{1,2}/\\d{1,2}\\b`, "i");
export const PARK_RULE = `an assistant parks a card only for an outside wait (mail in transit, a client to sign, Google indexing), for at most ${PARK_DAYS} days`;
function parkGate(who, after, fields) {
  if (who.kind !== "assistant" || after.lane !== "parked" || !["lane", "waiting", "review_on"].some((k) => k in fields)) return;
  const last = new Date(Date.now() + PARK_DAYS * 86400000).toISOString().slice(0, 10);
  if (!DATED.test(String(after.waiting || ""))) throw new HttpError(400, `${PARK_RULE}. Say in waiting what you wait on and when it started or is due, with a date, for example "Letter mailed 2026-11-19, arrives about 2026-11-21". An idea for later goes to lane backlog; a wait on a person is ask_person; a wait on another card names it in waiting and stays in Working.`);
  if ("lane" in fields && !("review_on" in fields) && (!after.review_on || after.review_on > last)) { fields.review_on = last; after.review_on = last; }
  if (after.review_on && after.review_on > last) throw new HttpError(400, `${PARK_RULE}: set review_on to ${last} or sooner.`);
}

// Pending is a person's own lane: a card goes there only through Pend, which says when it comes back
// (src/pend.js), and while it is there an assistant cannot move it. The owner, 19 Nov: "only pend things or wait if
// I say to do so". A person moving it out by hand brings it back early.
/** Snoozed by the Brain because its asks are for later. The owner of the card can still work on it. */
export const bySchedule = (card) => card.lane === "pending" && card.pend_by === "Brain";
export const PEND_ONLY = "a card goes to Pending only through Pend, which a person uses and which sets when it comes back";
function pendGate(who, now, fields) {
  if (!("lane" in fields)) return;
  if (fields.lane === "pending" && now.lane !== "pending") throw new HttpError(who.kind === "assistant" ? 403 : 400, PEND_ONLY);
  if (now.lane === "pending" && fields.lane !== "pending" && who.kind === "assistant" && !bySchedule(now)) {
    throw new HttpError(403, `${now.pend_by || "a person"} pended this card until ${now.pend_until || "a set time"} UTC. It comes back to its lane by itself then; until then only a person moves it. Write on it with add_log if you need to.`);
  }
}

// A next step that says to wait has to say on what. On 13 Nov a marketing card read "Wait for the approved web
// release" for hours with waiting empty and no ask, and no card or person held that release, so nothing moved.
// An assistant that writes such a step in Working or Ready for release names the card it waits on in waiting,
// or asks the person, or parks the card.
const WAIT_STEP = /^\s*(?:wait(?:ing)?|hold(?:ing)?|blocked|pause[ds]?)\b|\bwait(?:ing)?\s+(?:for|until|on)\b/i;
async function waitGate(db, who, after, fields, id) {
  if (who.kind !== "assistant" || !(("action" in fields) || ("waiting" in fields) || ("lane" in fields))) return;
  if (after.lane !== "progress" && after.lane !== "staging") return;
  if (!WAIT_STEP.test(String(after.action || "")) || String(after.waiting || "").trim()) return;
  if (id && await db.first("SELECT id FROM asks WHERE tenant_id = ?1 AND card_id = ?2 AND state = 'open' LIMIT 1", id)) return;
  throw new HttpError(400, "your next step says this card waits, but not on what: put the id of the card that will make it happen in waiting (file one with create_card and give it an owner if none exists), or ask the person with ask_person, or park the card with the reason and a review date. A wait on nothing tracked is never picked up.");
}

// Closing a project. When the last card of an active project reaches Done, the Brain files one close-out card:
// its coordinator writes a test plan from the brief, runs it, and asks the person to approve closing. An assistant
// can put that card in Done only after the person approved it (closeOutGate), and then the project is done too.
export const closeOutRef = (projectId) => `closeout:${projectId}`;

async function closeOutGate(db, who, now, fields) {
  if (fields.lane !== "done" || now.lane === "done" || who.kind !== "assistant" || !String(now.ref || "").startsWith("closeout:")) return;
  const yes = await db.first("SELECT id FROM asks WHERE tenant_id = ?1 AND card_id = ?2 AND kind = 'approval' AND state = 'answered' AND answer = 'Approved' LIMIT 1", now.id);
  if (!yes) throw new HttpError(400, "a close-out card is done only once the person approves closing the project: ask_person with kind approval, the test results (or why there is nothing to verify) in how, then move it to done after the yes");
}

async function afterProjectCardDone(db, who, card) {
  const p = await db.first("SELECT id, title, status FROM projects WHERE tenant_id = ?1 AND id = ?2", card.project_id);
  if (!p || p.status !== "active") return;
  const ref = closeOutRef(p.id);
  if (card.ref === ref) {
    const ev = await openEvent(db, { subject: `project:${p.id}`, actor: who, kind: "project", changes: { status: ["active", "done"], closed_by_card: card.id } });
    await db.run("UPDATE projects SET status = 'done', version = version + 1, updated_at = datetime('now'), updated_by = ?2 WHERE tenant_id = ?1 AND id = ?3 AND status = 'active'", who.name, p.id);
    await closeEvent(db, ev, "done");
    return;
  }
  const open = await db.first("SELECT COUNT(*) AS n FROM cards WHERE tenant_id = ?1 AND project_id = ?2 AND lane <> 'done'", p.id);
  if (open.n > 0 || await db.first("SELECT id FROM cards WHERE tenant_id = ?1 AND project_id = ?2 AND ref = ?3", p.id, ref)) return;
  const lead = await db.first("SELECT a.name FROM project_agents pa JOIN agents a ON a.tenant_id = ?1 AND a.id = pa.agent_id AND a.removed_at IS NULL"
    + " WHERE pa.tenant_id = ?1 AND pa.project_id = ?2 ORDER BY CASE WHEN lower(COALESCE(pa.role, '')) LIKE '%coordinat%' THEN 0 ELSE 1 END, a.name LIMIT 1", p.id);
  await createCard(db, who, {
    title: `Close out: verify "${p.title}"`.slice(0, 200), project_id: p.id, ref, lane: "queued", priority: "high", role: "Coordinator",
    ...(lead ? { owner: lead.name } : {}),
    action: "Write the test plan from the project brief, run it, record each result here, then ask the person to approve closing the project.",
    detail: [
      "Every other card in this project is done. Before the project closes:",
      "1. Write a test plan from the project's brief: each thing it says the person must be able to do, and each check it names. Leave out what a card already recorded as verified, and say which card.",
      "2. Run it where the brief says (production unless it says otherwise). Write each result here with times and ids; every claim about stored data comes from a query.",
      "3. If a check fails, file a card for the fix in this project and say so here. This card waits for it.",
      "4. Put any open point the brief lists to the person as a decision with options and a recommendation.",
      "5. Ask the person with one approval, \"Close the project\", with the results in how. If there is nothing to verify (research, a decision), say why in how instead.",
      "6. After the yes, move this card to done. The project closes with it and moves to Completed.",
    ].join("\n"),
  });
}

// A person's line is refused when the same words from the same person are
// already on the card from the last REPEAT_MINUTES, and anybody is refused past
// LINES_PER_MINUTE lines in a minute. On 10 November 2026 a card page re-sent one
// answer about once a second for half an hour, and every copy woke the agents.
export const REPEAT_MINUTES = 10;
export const LINES_PER_MINUTE = 30;

/** Append a line to a card's log. Nothing edits or removes one. */
export async function addNote(db, actor, id, text, { at = null, kind = "note", to = null, repeat = false } = {}) {
  const who = requireActor(actor);
  if (typeof text !== "string" || !text.trim()) throw new HttpError(400, "a note needs words");
  if (text.length > 4000) throw new HttpError(400, "a note is at most 4000 characters");
  const row = await cardRow(db, String(id || ""));
  if (!row) throw new HttpError(404, "no such card");
  if (kind !== "note" && kind !== "instruction") throw new HttpError(400, "a log line is a note or an instruction");
  if (kind === "instruction" && who.kind !== "person") throw new HttpError(403, "only a person instructs the assistants");
  // An instruction may name the one agent it is for. With no name it is for the card's owner. An assistant's note may
  // name another agent too: it reaches that agent's inbox and the watcher without handing the card over.
  if (to !== null && to !== undefined && to !== "") {
    if (kind !== "instruction" && who.kind !== "assistant") throw new HttpError(400, "only an instruction or an assistant's note is addressed to an agent");
    if (typeof to !== "string" || to.trim().length > 120) throw new HttpError(400, "to: an agent's name");
    to = to.trim();
    // A retired agent can be sent a line, which brings it back (wakeAgent).
    if (kind === "note" && !(await db.first("SELECT id FROM agents WHERE tenant_id = ?1 AND name = ?2 AND (removed_at IS NULL OR dormant_at IS NOT NULL)", to))) {
      throw new HttpError(400, `to: no agent named ${to}; list_agents gives the names`);
    }
  } else to = null;
  const ev = await openEvent(db, { cardId: row.id, actor: who, kind: "note", changes: to ? { text, kind, to } : { text, kind } });
  // An imported line carries its own time and is history, not a new message.
  if (at === null) {
    const recent = await db.first(
      "SELECT COUNT(*) AS n FROM card_log WHERE tenant_id = ?1 AND actor = ?2 AND at >= datetime('now', '-60 seconds')", who.name,
    );
    if (recent && recent.n >= LINES_PER_MINUTE) {
      await closeEvent(db, ev, "refused", "rate limit");
      throw new HttpError(429, `at most ${LINES_PER_MINUTE} lines a minute; wait a minute and send again`);
    }
    if (who.kind === "person" && !repeat) {
      const same = await db.first(
        "SELECT id FROM card_log WHERE tenant_id = ?1 AND card_id = ?2 AND actor = ?3 AND kind = ?4 AND text = ?5 AND at >= datetime('now', ?6) LIMIT 1",
        row.id, who.name, kind, text, `-${REPEAT_MINUTES} minutes`,
      );
      if (same) {
        await closeEvent(db, ev, "refused", "repeat");
        throw new HttpError(409, `already sent: the same words are on this card from you in the last ${REPEAT_MINUTES} minutes`);
      }
    }
  }
  await db.run(
    "INSERT INTO card_log (tenant_id, card_id, text, actor, at, actor_kind, kind, to_agent, agent) VALUES (?1, ?2, ?3, ?4, COALESCE(?5, datetime('now')), ?6, ?7, ?8, ?9)",
    row.id, text, who.name, at, who.kind, kind, to, who.agent,
  );
  await closeEvent(db, ev, "done");
  if (to) await wakeAgent(db, who, to, "note");
  const line = await db.first(
    "SELECT id, at, text, actor, actor_kind, kind FROM card_log WHERE tenant_id = ?1 AND card_id = ?2 ORDER BY id DESC LIMIT 1", row.id,
  );
  return { card_id: row.id, id: line.id, at: line.at, actor: line.actor, actor_kind: line.actor_kind || null, kind: line.kind };
}

const EXPORT_LINES = 2000;
/**
 * Every card with its log, for an assistant that cannot use MCP, and for whoever takes their board elsewhere. Read
 * only. No limit on cards: an export that leaves some out has to say so, and this one leaves none out. The logs are
 * read in pages for the whole board, not card by card, which took four statements a card.
 */
export async function exportJson(db) {
  const tenant = await db.tenant();
  const cards = await withPickup(db, (await db.all(`${WITH_ACTIVITY} WHERE tenant_id = ?1${BOARD_ORDER}`)).map(shapeCard));
  const logs = new Map(cards.map((c) => [c.id, c.log = []]));
  for (let last = 0, page; !page || page.length === EXPORT_LINES; last = page.at(-1)?.id) {
    // NOT INDEXED: walk by id. Through a tenant index, SQLite reads and sorts every line again for each page.
    page = await db.all(`SELECT id, card_id, at, text, actor, actor_kind, kind, to_agent FROM card_log NOT INDEXED WHERE tenant_id = ?1 AND id > ?2 ORDER BY id LIMIT ${EXPORT_LINES}`, last);
    for (const l of page) logs.get(l.card_id)?.push(shapeLine(l));
  }
  for (const log of logs.values()) log.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id - b.id));
  return { tenant: tenant ? tenant.id : db.tenantId, tenant_name: tenant ? tenant.name : null, exported_at: new Date().toISOString(), cards };
}

/** The same, as Markdown, grouped by lane. */
export async function exportMarkdown(db) {
  const data = await exportJson(db);
  const out = [`# Board: ${data.tenant_name || data.tenant}`, "", `Exported ${data.exported_at}. Read only.`, ""];
  for (const lane of LANES) {
    const cards = data.cards.filter((c) => c.lane === lane);
    if (!cards.length) continue;
    out.push(`## ${lane} (${cards.length})`, "");
    for (const c of cards) {
      out.push(`### ${c.title}${c.ref ? ` (${c.ref})` : ""}`, "");
      for (const k of ["area", "owner", "priority", "due", "waiting", "review_on", "action", "summary"]) if (c[k]) out.push(`- ${k}: ${c[k]}`);
      out.push(`- id: ${c.id}, version ${c.version}, updated ${c.updated_at}`);
      for (const l of c.links) out.push(`- link: [${l.label}](${l.url})`);
      if (c.detail) out.push("", c.detail);
      if (c.log.length) out.push("", "Log:", ...c.log.map((l) => `- ${l.at} ${l.actor}${l.kind === "instruction" ? " (instruction)" : ""}: ${l.text}`));
      out.push("");
    }
  }
  return out.join("\n");
}

/** An instruction older than this many days leaves the inbox, answered or not (the owner, 8 Dec, ask df041974). */
export const INSTRUCTION_DAYS = 30;

/**
 * Instructions waiting for an assistant: lines of kind 'instruction' with no
 * line by an assistant on the same card after them. Oldest first. `to` is
 * the agent it is for: the one the person named, or else the card's owner.
 */
export async function inbox(db, { limit = 50, agent = null, coordinator = false, since = undefined, now = Date.now() } = {}) {
  const n = Math.min(Math.max(Number.isInteger(limit) ? limit : 50, 1), 200);
  // Handled: after the instruction an assistant wrote on the card, changed it, or asked a person on it.
  // A handled instruction stays on the card's log for good; it only leaves the inbox.
  // One addressed to a registered agent (an answer to that agent's ask, or a person naming it) is handled only by
  // that agent once the write says which agent made it; a write that names no agent counts as before (d4021b6c).
  const mineOnly = (w) => ` AND (l.to_agent IS NULL OR ${w}.agent IS NULL OR ${w}.agent = l.to_agent`
    + " OR NOT EXISTS (SELECT 1 FROM agents g WHERE g.tenant_id = ?1 AND g.name = l.to_agent AND g.removed_at IS NULL))";
  // The event that wrote line l. "After" a line is by event id, not by the clock, so a write in the same second counts.
  // P221: the newest match in index order (events_card_note), not MAX(id), which read every earlier event on the card.
  // Event ids rise with time, so the newest by time, then id, is the same event.
  const lineEvent = "(SELECT x.id FROM events x WHERE x.tenant_id = ?1 AND x.card_id = l.card_id AND x.kind = 'note' AND x.actor = l.actor AND x.at <= l.at AND json_extract(x.changes_json, '$.text') = l.text ORDER BY x.at DESC, x.id DESC LIMIT 1)";
  // For an imported line with no event of its own: the last event on the card at or before its time, the same way.
  const lastBefore = "(SELECT y.id FROM events y WHERE y.tenant_id = ?1 AND y.card_id = l.card_id AND y.at <= l.at ORDER BY y.at DESC, y.id DESC LIMIT 1)";
  const rows = await db.all(
    "SELECT l.id, l.card_id, l.at, l.actor, l.text, l.to_agent, c.title, c.lane, c.version, c.owner FROM card_log l JOIN cards c ON c.tenant_id = ?1 AND c.id = l.card_id"
    + " WHERE l.tenant_id = ?1 AND l.kind = 'instruction' AND l.at > ?2"
    + ` AND NOT EXISTS (SELECT 1 FROM card_log a WHERE a.tenant_id = ?1 AND a.card_id = l.card_id AND a.id > l.id AND a.actor_kind = 'assistant'${mineOnly("a")})`
    // "After" is by event, not by the clock: the instruction's own note event, or for an imported line with none,
    // the last event on the card at or before its time. A change in the same second but before it does not count.
    + ` AND NOT EXISTS (SELECT 1 FROM events e WHERE e.tenant_id = ?1 AND e.card_id = l.card_id AND e.actor_kind = 'assistant' AND e.state = 'done' AND e.kind IN ('update', 'note', 'ask')${mineOnly("e")}`
    + ` AND e.id > COALESCE(${lineEvent},`
    + ` ${lastBefore}, 0))`
    + " ORDER BY l.id LIMIT 500",
    // P212: only the last INSTRUCTION_DAYS, through card_log_instruction. Reading every instruction ever written to
    // find the few unanswered was about 9,000 rows, several times per wake.
    new Date(now - INSTRUCTION_DAYS * 86400000).toISOString().slice(0, 19).replace("T", " "));
  // Who it is for: the agent it names if that agent is registered, else the card's owner if registered,
  // else nobody (unrouted: the coordinators see it). A name that never registered cannot hold an instruction forever.
  const agents = new Set((await db.all("SELECT name FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL")).map((a) => a.name));
  const route = (r) => (r.to_agent && agents.has(r.to_agent) ? r.to_agent : r.owner && agents.has(r.owner) ? r.owner : null);
  const items = rows.map((r) => ({ instruction_id: r.id, card_id: r.card_id, card_title: r.title, lane: r.lane, card_version: r.version, card_owner: r.owner || null, to: route(r), named: r.to_agent || null, at: r.at, from: r.actor, text: r.text }));
  // An agent's own inbox holds only what is for it; a coordinator also gets what is for nobody.
  // A line one assistant addressed to another (add_log with to) is in the addressee's inbox until it next checks in
  // (check_in shows it once; `since` is when that agent last checked in before this one), or until the addressed agent
  // writes on, changes or asks on its card after it. The sender's own later lines never clear it, so a handoff is not
  // lost while the sender keeps working. On 13 Nov a coordinator answered one with two log lines and was still nudged
  // for it every 20 minutes, because only a check_in cleared it.
  // Which agent wrote is the agent the write names. Every Claude session on one account writes as the same actor, so
  // comparing actors took the addressee for the sender and nothing cleared (d4021b6c). A write that names no agent
  // falls back to the old test: an assistant whose actor is not the sender's.
  const byAddressee = (w) => `(${w}.agent = l.to_agent OR (${w}.agent IS NULL AND ${w}.actor <> l.actor))`;
  // P205: agents first (CROSS JOIN keeps that order in SQLite), then each addressee's lines from its own last check-in,
  // through card_log_to_agent. Starting from the oldest check-in of all (P200) read every agent's lines since a
  // dormant agent last checked in.
  const sent = await db.all(
    "SELECT l.id, l.card_id, l.at, l.actor, l.agent, l.text, l.to_agent, c.title, c.lane, c.version, c.owner FROM agents a"
    + " CROSS JOIN card_log l JOIN cards c ON c.tenant_id = ?1 AND c.id = l.card_id"
    + " WHERE a.tenant_id = ?1 AND a.removed_at IS NULL AND l.tenant_id = ?1 AND l.to_agent = a.name"
    + " AND l.kind = 'note' AND l.actor_kind = 'assistant' AND l.to_agent IS NOT NULL AND l.at > COALESCE(?2, a.last_seen_at, '')"
    + ` AND NOT EXISTS (SELECT 1 FROM card_log w WHERE w.tenant_id = ?1 AND w.card_id = l.card_id AND w.id > l.id AND w.actor_kind = 'assistant' AND ${byAddressee("w")})`
    + ` AND NOT EXISTS (SELECT 1 FROM events e WHERE e.tenant_id = ?1 AND e.card_id = l.card_id AND e.actor_kind = 'assistant' AND ${byAddressee("e")} AND e.state = 'done' AND e.kind IN ('update', 'ask') AND e.id > COALESCE(${lineEvent}, ${lastBefore}, 0))`
    + (agent ? " AND a.name = ?3" : "") + " ORDER BY l.id LIMIT 200",
    agent && since !== undefined ? (since || "") : null, ...(agent ? [agent] : []));
  const notes = sent.map((r) => ({ instruction_id: r.id, card_id: r.card_id, card_title: r.title, lane: r.lane, card_version: r.version, card_owner: r.owner || null, to: r.to_agent, named: r.to_agent, at: r.at, from: r.actor, from_agent: r.agent || null, text: r.text, from_assistant: true }));
  const mine = agent ? items.filter((i) => i.to === agent || (coordinator && !i.to)) : items;
  return [...mine, ...notes].sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.instruction_id - y.instruction_id)).slice(0, n);
}

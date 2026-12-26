// Ideas with agent feedback (P112, card 2c75be9e). The owner sends an idea; it becomes a card in the Idea area, owned by a
// coordinator (one that reviews first), else a Reviewer, whose watcher nudges it. The agent writes its
// feedback on the card in one line, and the Ideas page shows each idea with its latest feedback.
import { HttpError, createCard, addNote, requireActor, openEvent, closeEvent } from "./cards.js";

export const IDEA_AREA = "Idea";
const KEPT = "\n\nKept from the Brain's Ideas page, without a review.";
const SENT = "\n\nSent as an idea from the Brain's Ideas page.";
const LIVE_MINUTES = 60;
const STARTED = "Started as a card: ";
const rolesOf = (a) => { try { return JSON.parse(a.roles_json || "[]").map((r) => String(r).toLowerCase()); } catch { return []; } };

/** Who reviews. A coordinator spans every business, so ideas go to coordinators first: one that also reviews, live, then
 * any live coordinator, then the most recently seen coordinator that reviews, then any coordinator. A specialist with
 * the Reviewer role (say an iOS contract reviewer) gets an idea only when there is no coordinator at all (P218).
 * Claude first within each step, then the most recently seen. Null leaves it for sorting. */
export async function reviewer(db) {
  const agents = await db.all("SELECT name, provider, roles_json, last_seen_at FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL AND dormant_at IS NULL");
  const cutoff = new Date(Date.now() - LIVE_MINUTES * 60000).toISOString().replace("T", " ").slice(0, 19);
  const isLive = (a) => a.last_seen_at && a.last_seen_at >= cutoff;
  const reviews = (a) => rolesOf(a).includes("reviewer");
  const coordinates = (a) => rolesOf(a).some((r) => /coordinat/.test(r));
  const rank = (list) => list.sort((x, y) => (x.provider === "claude" ? 0 : 1) - (y.provider === "claude" ? 0 : 1) || ((x.last_seen_at || "") < (y.last_seen_at || "") ? 1 : -1));
  const steps = [(a) => isLive(a) && coordinates(a) && reviews(a), (a) => isLive(a) && coordinates(a), (a) => coordinates(a) && reviews(a), coordinates,
    (a) => isLive(a) && reviews(a), reviews];
  for (const step of steps) { const pick = rank(agents.filter(step))[0]; if (pick) return pick.name; }
  return null;
}

/** Send an idea. It is filed as a card for a reviewer, who writes its feedback there. */
export async function sendIdea(db, actor, input) {
  requireActor(actor);
  const text = input && typeof input.text === "string" ? input.text.trim() : "";
  if (text.length < 12) throw new HttpError(400, "an idea this short is hard to evaluate: say what and for whom");
  if (text.length > 6000) throw new HttpError(400, "an idea is at most 6000 characters");
  const theme = input.theme === undefined || input.theme === null || input.theme === "" ? null : input.theme;
  if (theme !== null && (typeof theme !== "string" || !theme.trim() || theme.trim().length > 40)) throw new HttpError(400, "theme is a few words, at most 40 characters");
  const title = text.split("\n")[0].slice(0, 140);
  // Just keep it (P180): kept as an idea, given to nobody, asking nothing. Start it from the Ideas page when ready.
  if (input.keep === true) {
    const card = await createCard(db, actor, { title, type: "idea", area: IDEA_AREA, priority: "normal", lane: "backlog", ...(theme ? { theme: theme.trim() } : {}),
      detail: text + KEPT, action: "Kept idea, no review asked. Start it from the Ideas page when it is time." });
    return { card_id: card.id, owner: null, kept: true };
  }
  const owner = await reviewer(db);
  const card = await createCard(db, actor, {
    title, type: "idea", area: IDEA_AREA, role: "Reviewer", priority: "normal", ...(theme ? { theme: theme.trim() } : {}),
    lane: owner ? "queued" : "inbox", ...(owner ? { owner } : {}),
    detail: text + SENT,
    action: "Evaluate this idea and write your feedback on this card as one line: Worth it (yes, no or maybe and why) | Effort | Risks | Next step. Set its theme with update_card if it has none: one of the workspace's businesses (settings), Personal, or another of a few words. Then move the card to Backlog with that line as its summary. Ask the person only if you cannot judge it without them.",
  });
  return { card_id: card.id, owner: owner || null, kept: false };
}

/** Ideas, newest first, each with the latest line an agent wrote on it. */
export async function listIdeas(db, { limit = 200 } = {}) {
  const n = Math.min(Math.max(limit, 1), 500);
  const cards = await db.all("SELECT id, title, detail, lane, owner, summary, theme, version, created_at FROM cards WHERE tenant_id = ?1 AND area = ?2 ORDER BY created_at DESC LIMIT " + n, IDEA_AREA);
  if (!cards.length) return [];
  // Three queries however many ideas (P143): each idea's latest assistant line, and its start line, read for all at once.
  const ideaIds = "SELECT id FROM cards WHERE tenant_id = ?1 AND area = ?2";
  const fb = new Map((await db.all("SELECT l.card_id, l.text, l.at, l.agent, l.actor FROM card_log l WHERE l.tenant_id = ?1 AND l.actor_kind = 'assistant' AND l.card_id IN (" + ideaIds + ")"
    + " AND l.id = (SELECT MAX(m.id) FROM card_log m WHERE m.tenant_id = ?1 AND m.card_id = l.card_id AND m.actor_kind = 'assistant')", IDEA_AREA)).map((r) => [r.card_id, r]));
  const st = new Map((await db.all("SELECT card_id, text FROM card_log WHERE tenant_id = ?1 AND text LIKE ?3 AND card_id IN (" + ideaIds + ") ORDER BY id", IDEA_AREA, STARTED + "%")).map((r) => [r.card_id, r.text]));
  const rel = new Map();
  for (const l of await db.all("SELECT a, b FROM idea_links WHERE tenant_id = ?1 ORDER BY created_at")) {
    for (const [x, y] of [[l.a, l.b], [l.b, l.a]]) { if (!rel.has(x)) rel.set(x, []); if (!rel.get(x).includes(y)) rel.get(x).push(y); }
  }
  return cards.map((c) => {
    const f = fb.get(c.id), started = st.get(c.id);
    const d = String(c.detail || ""), kept = d.endsWith(KEPT);
    return { started: started ? started.slice(STARTED.length).trim() : null, card_id: c.id, title: c.title, idea: kept ? d.slice(0, -KEPT.length) : d.endsWith(SENT) ? d.slice(0, -SENT.length) : d, lane: c.lane, owner: c.owner || null,
      kept, theme: c.theme || null, related: rel.get(c.id) || [], version: c.version,
      created_at: c.created_at, summary: c.summary || null, feedback: f ? { text: f.text, at: f.at, by: f.agent || String(f.actor || "").replace(/^.* via /, "") } : null };
  });
}

// Start it (P134): an idea worth doing becomes work. A new card goes to the Inbox for a coordinator to sort, its
// detail says which idea it came from, and the idea's log says where it went. An idea starts once.
export async function startIdea(db, actor, ideaId) {
  requireActor(actor);
  const idea = await db.first("SELECT id, title, detail FROM cards WHERE tenant_id = ?1 AND id = ?2 AND area = ?3", ideaId, IDEA_AREA);
  if (!idea) throw new HttpError(404, "no such idea");
  if (await db.first("SELECT id FROM card_log WHERE tenant_id = ?1 AND card_id = ?2 AND text LIKE ?3 LIMIT 1", ideaId, STARTED + "%")) throw new HttpError(409, "this idea was already started as a card");
  const d = String(idea.detail || idea.title), text = d.endsWith(KEPT) ? d.slice(0, -KEPT.length) : d.endsWith(SENT) ? d.slice(0, -SENT.length) : d;
  const card = await createCard(db, actor, { title: idea.title, lane: "inbox", priority: "normal", detail: text + "\n\nStarted from the idea /cards/" + idea.id + "." },
    // Same title, same person, moments apart: createCard's retry guard would hand back the idea itself. The 409 above
    // already stops a second start, and an Inbox card with no owner passes no other gate.
    { rules: false });
  await addNote(db, actor, ideaId, STARTED + card.id);
  return { card_id: card.id };
}

/** Link two ideas as related (P180). Once is enough: the same two again does nothing. A link is never removed. */
export async function linkIdeas(db, actor, from, to) {
  const who = requireActor(actor);
  const [x, y] = [String(from || ""), String(to || "")];
  if (x === y) throw new HttpError(400, "an idea is not related to itself");
  const a = await db.first("SELECT id, title FROM cards WHERE tenant_id = ?1 AND id = ?2 AND area = ?3", x, IDEA_AREA);
  const b = await db.first("SELECT id, title FROM cards WHERE tenant_id = ?1 AND id = ?2 AND area = ?3", y, IDEA_AREA);
  if (!a || !b) throw new HttpError(404, "no such idea");
  const [lo, hi] = x < y ? [x, y] : [y, x];
  if (await db.first("SELECT a FROM idea_links WHERE tenant_id = ?1 AND a = ?2 AND b = ?3", lo, hi)) return { linked: [lo, hi], already: true };
  const ev = await openEvent(db, { subject: `idea:${lo}`, actor: who, kind: "update", changes: { related: [lo, hi] } });
  await db.run("INSERT INTO idea_links (tenant_id, a, b, created_by, created_by_kind, agent) VALUES (?1, ?2, ?3, ?4, ?5, ?6)", lo, hi, who.name, who.kind, who.agent);
  await closeEvent(db, ev, "done");
  await addNote(db, actor, a.id, "Related to the idea: " + b.title.slice(0, 120) + " (/cards/" + b.id + ")");
  await addNote(db, actor, b.id, "Related to the idea: " + a.title.slice(0, 120) + " (/cards/" + a.id + ")");
  return { linked: [lo, hi], already: false };
}

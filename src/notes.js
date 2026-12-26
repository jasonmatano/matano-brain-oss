// Daily notes (P112, card 2c75be9e): the second brain's notebook. Each note is personal or business, filed under its
// day in the workspace's time zone (src/zone.js), and searchable. Notes are never edited or deleted; a correction is a new note.
import { HttpError, openEvent, closeEvent, requireActor } from "./cards.js";
import { likeTerm, searchWords } from "./db.js";
import { IDEA_AREA } from "./ideas.js";
import { dayIn, zoneOf } from "./zone.js";

export const NOTE_KINDS = ["personal", "business"];
const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + "T00:00:00Z"));
const shape = (r) => ({ id: r.id, day: r.day, kind: r.kind, text: r.text, created_by: r.created_by, created_by_kind: r.created_by_kind || null, agent: r.agent || null, created_at: r.created_at });

/** Write a note. A person writes their own; an assistant may file one for them (it is marked with the agent). */
export async function writeNote(db, actor, input) {
  const who = requireActor(actor);
  const b = input && typeof input === "object" ? input : {};
  const text = typeof b.text === "string" ? b.text.trim() : "";
  if (text.length < 3) throw new HttpError(400, "a note is too short to mean anything later");
  if (text.length > 8000) throw new HttpError(400, "a note is at most 8000 characters");
  const kind = b.kind === undefined ? "business" : b.kind;
  if (!NOTE_KINDS.includes(kind)) throw new HttpError(400, "kind is personal or business");
  if (b.day !== undefined && !isDay(b.day)) throw new HttpError(400, "day is YYYY-MM-DD");
  const day = b.day || dayIn(await zoneOf(db));
  const id = crypto.randomUUID();
  const ev = await openEvent(db, { subject: `note:${id}`, actor: who, kind: "note", changes: { note: { day, kind } } });
  await db.run("INSERT INTO notes (tenant_id, id, day, kind, text, created_by, created_by_kind, agent) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
    id, day, kind, text, who.name, who.kind, who.agent);
  await closeEvent(db, ev, "done");
  return shape(await db.first("SELECT * FROM notes WHERE tenant_id = ?1 AND id = ?2", id));
}

/** Notes, newest day first and newest first within a day. q searches the text; kind and day narrow it. */
export async function listNotes(db, { q, kind, day, limit = 300 } = {}) {
  const where = ["tenant_id = ?1"], binds = [];
  const add = (sql, v) => { binds.push(v); where.push(sql.replace("?", `?${binds.length + 1}`)); };
  // A Work log (P186) or weekly recap (P237) is read like any note, but only the Brain writes one (src/worklog.js).
  if (kind) { if (![...NOTE_KINDS, "log", "week"].includes(kind)) throw new HttpError(400, "kind is personal, business, log or week"); add("kind = ?", kind); }
  if (day) { if (!isDay(day)) throw new HttpError(400, "day is YYYY-MM-DD"); add("day = ?", day); }
  // Every word of the search has to be in the note. One pattern per word, each within D1's 50 bytes (src/db.js).
  for (const w of searchWords(q)) add("text LIKE ? ESCAPE '\\'", likeTerm(w));
  const n = Math.min(Math.max(Number.isInteger(limit) ? limit : 300, 1), 1000);
  return (await db.all(`SELECT * FROM notes WHERE ${where.join(" AND ")} ORDER BY day DESC, created_at DESC, id LIMIT ${n}`, ...binds)).map(shape);
}

// Related notes and ideas (P132): what was written down about a piece of work, found from the work's card. A note or
// idea counts when it shares at least two of the title's words (one, for a title with only one), best match first.
const SKIP = new Set("about after also back been before from have into just make more need needs only over some than that their them then they this what when will with your".split(" "));
const wordsOf = (t) => new Set((String(t || "").toLowerCase().match(/[a-z0-9]+/g) || []).filter((w) => w.length >= 4 && !SKIP.has(w)));
export async function relatedTo(db, cardId, { limit = 5 } = {}) {
  const card = await db.first("SELECT id, title FROM cards WHERE tenant_id = ?1 AND id = ?2", cardId);
  if (!card) throw new HttpError(404, "no such card");
  const want = [...wordsOf(card.title)].slice(0, 10);
  if (!want.length) return { notes: [], ideas: [] };
  const need = Math.min(2, want.length);
  const score = (text) => { const have = wordsOf(text); return want.filter((w) => have.has(w)).length; };
  const best = (rows, text) => rows.map((r) => ({ r, n: score(text(r)) })).filter((x) => x.n >= need).sort((a, b) => b.n - a.n).slice(0, limit).map((x) => x.r);
  const notes = await db.all("SELECT * FROM notes WHERE tenant_id = ?1 ORDER BY day DESC, created_at DESC, id LIMIT 500");
  const ideas = await db.all("SELECT id, title, detail, lane FROM cards WHERE tenant_id = ?1 AND area = ?2 AND id <> ?3 ORDER BY created_at DESC LIMIT 500", IDEA_AREA, cardId);
  return {
    notes: best(notes, (n) => n.text).map(shape),
    ideas: best(ideas, (c) => c.title + " " + (c.detail || "")).map((c) => ({ card_id: c.id, title: c.title, lane: c.lane })),
  };
}

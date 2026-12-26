// The one-time import of a board's cards (P6). Owner only.
//
// Everything is checked before anything is written: one bad card refuses the
// whole import and names every problem. A dry run (the default) answers what
// would happen and writes nothing. A card whose id exists is skipped, so
// running the import twice adds nothing the second time. Log lines keep their
// time and their author's name, marked "(imported)", because the person
// importing did not write them. A card's `updated` becomes its updated_at.
import { HttpError, LANES, cleanFields, createCard, addNote } from "./cards.js";

const MAX_CARDS = 500;
const MAX_LINES = 500;
const sqlTime = (v) => new Date(v).toISOString().replace("T", " ").slice(0, 19);

export async function importCards(db, actor, input) {
  if (!input || !Array.isArray(input.cards) || !input.cards.length || input.cards.length > MAX_CARDS) {
    throw new HttpError(400, `cards: a list of 1 to ${MAX_CARDS}`);
  }
  const map = input.lane_map && typeof input.lane_map === "object" ? input.lane_map : {};
  const dry = input.dry_run !== false;
  const problems = [];
  const plan = [];
  const seen = new Set();
  input.cards.forEach((c, i) => {
    const where = `card ${i + 1}${c && c.id ? ` (${c.id})` : ""}`;
    if (!c || typeof c !== "object") { problems.push(`${where}: not an object`); return; }
    if (typeof c.id !== "string" || !/^[A-Za-z0-9._:-]{1,100}$/.test(c.id)) { problems.push(`${where}: id is 1 to 100 letters, digits or . _ : -`); return; }
    if (seen.has(c.id)) { problems.push(`${where}: the id appears twice`); return; }
    seen.add(c.id);
    const lane = LANES.includes(c.lane) ? c.lane : map[c.lane];
    if (!LANES.includes(lane)) { problems.push(`${where}: lane "${c.lane}" maps to nothing; add it to lane_map`); return; }
    const { id, log, lane: _l, updated, ...rest } = c;
    if (updated !== undefined && (typeof updated !== "string" || Number.isNaN(Date.parse(updated)))) { problems.push(`${where}: updated is not a date`); return; }
    let fields;
    try { fields = cleanFields({ ...rest, lane }, { creating: true }); } catch (e) { problems.push(`${where}: ${e.message}`); return; }
    const lines = log === undefined ? [] : log;
    if (!Array.isArray(lines) || lines.length > MAX_LINES) { problems.push(`${where}: log is a list of at most ${MAX_LINES}`); return; }
    for (const [j, l] of lines.entries()) {
      if (!l || typeof l.text !== "string" || !l.text.trim() || l.text.length > 4000) problems.push(`${where}: log line ${j + 1} needs text of at most 4000 characters`);
      else if (l.at !== undefined && l.at !== "" && (typeof l.at !== "string" || Number.isNaN(Date.parse(l.at)))) problems.push(`${where}: log line ${j + 1} has a time that is not a date`);
    }
    plan.push({ id, from: c.lane, fields, lines, updated: updated ? sqlTime(updated) : null });
  });
  if (problems.length) throw new HttpError(400, "nothing was imported", { problems });

  const existing = new Set();
  for (const p of plan) {
    if (await db.first("SELECT id FROM cards WHERE tenant_id = ?1 AND id = ?2", p.id)) existing.add(p.id);
  }
  const todo = plan.filter((p) => !existing.has(p.id));
  const lanes = {};
  for (const p of todo) { const k = `${p.from} -> ${p.fields.lane}`; lanes[k] = (lanes[k] || 0) + 1; }
  const summary = { dry_run: dry, would_create: todo.length, log_lines: todo.reduce((n, p) => n + p.lines.length, 0), skipped_existing: [...existing], lanes };
  if (dry) return summary;

  for (const p of todo) {
    await createCard(db, actor, p.fields, { id: p.id, kind: "import", rules: false });
    for (const l of p.lines) {
      const who = `${typeof l.actor === "string" && l.actor.trim() ? l.actor.trim().slice(0, 120) : "unknown"} (imported)`;
      // A line the source kept no time for takes the card's own last change, the nearest time it has.
      const at = l.at ? sqlTime(l.at) : p.updated;
      await addNote(db, who, p.id, l.text, { at });
    }
    // The source board's own "last changed", kept rather than replaced by the time of the import.
    if (p.updated) await db.run("UPDATE cards SET updated_at = ?2 WHERE tenant_id = ?1 AND id = ?3", p.updated, p.id);
  }
  return { ...summary, dry_run: false, created: todo.length };
}

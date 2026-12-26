// Turns the Control Center's "tasks" collection, saved as JSON files by the
// ArtifactData tool (out_dir), into the body POST /api/import takes:
//
//   node scripts/board-export.mjs <out_dir>/tasks > board.json
//
// A file may hold the card's fields at the top or under `data`. The card id is
// its `id`, or the file name. Only card fields are kept; every other key (the
// store's version, timestamps and the like) is dropped and named on stderr, so
// the import's own checks see exactly what would be written.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, basename } from "node:path";

const KEEP = ["id", "lane", "order", "area", "ref", "owner", "waiting", "title", "detail", "action", "summary", "links", "log", "updated", "priority", "due", "review_on"];

export function toImport(docs) {
  const dropped = new Set();
  const cards = docs.map(({ name, doc }) => {
    const src = doc && typeof doc.data === "object" && doc.data && !Array.isArray(doc.data) ? doc.data : doc;
    const card = {};
    for (const [k, v] of Object.entries(src || {})) {
      if (KEEP.includes(k)) card[k] = v; else dropped.add(k);
    }
    if (card.id === undefined) card.id = name;
    if (Array.isArray(card.log)) {
      card.log = card.log.map((l) => (typeof l === "string" ? { text: l } : { at: l && l.at, actor: l && l.actor, text: l && l.text }));
    }
    return card;
  });
  cards.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return { body: { exported_at: new Date().toISOString(), source: "control-center", cards }, dropped: [...dropped].sort() };
}

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) {
  const dir = process.argv[2];
  if (!dir || !statSync(dir).isDirectory()) { console.error("usage: node scripts/board-export.mjs <folder of card .json files>"); process.exit(2); }
  const docs = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => ({ name: f.slice(0, -5), doc: JSON.parse(readFileSync(join(dir, f), "utf8")) }));
  const { body, dropped } = toImport(docs);
  if (dropped.length) console.error(`dropped keys that are not card fields: ${dropped.join(", ")}`);
  console.error(`${body.cards.length} cards`);
  process.stdout.write(JSON.stringify(body, null, 2) + "\n");
}

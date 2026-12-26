// A migration may add, but not take away what the version before it uses (project afec3d3d). An upgrade runs the
// migrations first, so the old version runs on the new tables for a moment, and for longer if the deploy fails. This
// compares the tables before and after each migration, so rebuilding a table the long way is fine. It starts after 0040.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";

const DIR = new URL("../migrations/", import.meta.url), SINCE = "0040";
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();

function shape(db) {
  const out = new Map();
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all())
    for (const c of db.prepare(`PRAGMA table_info("${name}")`).all()) out.set(`${name}.${c.name}`, { must: c.notnull === 1 && c.dflt_value === null && !c.pk });
  return out;
}
/** What an older version would trip over: a column gone, or a new one it does not know it must fill in. */
export function breaks(before, after) {
  const tables = new Set([...before.keys()].map((k) => k.split(".")[0]));
  return [...[...before.keys()].filter((k) => !after.has(k)).map((k) => `${k} is gone`),
    ...[...after].filter(([k, c]) => c.must && tables.has(k.split(".")[0]) && !(before.has(k) && before.get(k).must)).map(([k]) => `${k} must be filled in, and has no default`)];
}

test("no migration takes away what the version before it uses", () => {
  const db = new DatabaseSync(":memory:");
  for (const f of files) {
    const before = shape(db);
    db.exec(readFileSync(new URL(f, DIR), "utf8"));
    if (f.slice(0, 4) > SINCE) assert.deepEqual(breaks(before, shape(db)), [], `${f}: add the new thing now, and remove the old one in a later release`);
  }
});

test("the comparison sees each way to break an older version, and passes a table rebuilt the long way", () => {
  const seen = (sql) => { const db = new DatabaseSync(":memory:"); db.exec("CREATE TABLE a (id INTEGER PRIMARY KEY, x TEXT, y TEXT); CREATE TABLE b (z TEXT)"); const was = shape(db); db.exec(sql); return breaks(was, shape(db)); };
  assert.deepEqual(seen("DROP TABLE b"), ["b.z is gone"]);
  assert.deepEqual(seen("ALTER TABLE a DROP COLUMN y"), ["a.y is gone"]);
  assert.deepEqual(seen("ALTER TABLE a RENAME COLUMN x TO w"), ["a.x is gone"]);
  assert.deepEqual(seen("CREATE TABLE n (id INTEGER PRIMARY KEY, x TEXT, y TEXT, w TEXT NOT NULL); DROP TABLE a; ALTER TABLE n RENAME TO a"), ["a.w must be filled in, and has no default"]);
  assert.deepEqual(seen("CREATE TABLE n (id INTEGER PRIMARY KEY, x TEXT, y TEXT, w TEXT NOT NULL DEFAULT ''); DROP TABLE a; ALTER TABLE n RENAME TO a; CREATE TABLE c (q TEXT NOT NULL)"), []);
});

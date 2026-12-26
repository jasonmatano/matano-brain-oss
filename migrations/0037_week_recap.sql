-- 0037: the weekly recap (P237, the owner 16 Dec 2026: "have a daily and weekly recap ability"). A note may now be of kind
-- 'week': one per Monday to Sunday Eastern week, filed under its Monday, written by the Brain once the week is over.
-- SQLite cannot change a CHECK in place, so the notes table is rebuilt with every row kept as it was, as in 0027.
-- Notes stay append only.

CREATE TABLE notes_new (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  id              TEXT NOT NULL,
  day             TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('personal', 'business', 'log', 'week')),
  text            TEXT NOT NULL,
  created_by      TEXT NOT NULL,
  created_by_kind TEXT CHECK (created_by_kind IN ('person', 'assistant')),
  agent           TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, id)
);
INSERT INTO notes_new (tenant_id, id, day, kind, text, created_by, created_by_kind, agent, created_at)
  SELECT tenant_id, id, day, kind, text, created_by, created_by_kind, agent, created_at FROM notes;
DROP TABLE notes;
ALTER TABLE notes_new RENAME TO notes;
CREATE INDEX IF NOT EXISTS notes_day ON notes (tenant_id, day);
CREATE UNIQUE INDEX IF NOT EXISTS notes_one_log ON notes (tenant_id, day) WHERE kind = 'log';
-- One weekly recap per week.
CREATE UNIQUE INDEX IF NOT EXISTS notes_one_week ON notes (tenant_id, day) WHERE kind = 'week';

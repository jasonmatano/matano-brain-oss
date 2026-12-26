-- 0027: the daily Work log (P186, card fb41da13). A note may now be of kind 'log': one per Eastern day, written by the
-- Brain from that day's card activity. SQLite cannot change a CHECK in place, so the notes table is rebuilt with every
-- row kept as it was. Notes stay append only.

CREATE TABLE notes_new (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  id              TEXT NOT NULL,
  day             TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('personal', 'business', 'log')),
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
-- One Work log per day: a second write for the same day fails instead of doubling it.
CREATE UNIQUE INDEX IF NOT EXISTS notes_one_log ON notes (tenant_id, day) WHERE kind = 'log';

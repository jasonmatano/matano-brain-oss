-- 0021: daily notes (P112, card 2c75be9e). The Brain as a second brain: the owner's personal and business notes, kept by
-- Eastern day and searchable, in one place instead of Notion, Obsidian and OneDrive. A note is never edited or
-- deleted; what was written when stays on record, like the card log.

CREATE TABLE IF NOT EXISTS notes (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  id              TEXT NOT NULL,
  day             TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('personal', 'business')),
  text            TEXT NOT NULL,
  created_by      TEXT NOT NULL,
  created_by_kind TEXT CHECK (created_by_kind IN ('person', 'assistant')),
  agent           TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS notes_day ON notes (tenant_id, day);

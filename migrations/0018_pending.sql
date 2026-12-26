-- 0018: Pending, the person's own lane (card dc0f3ebb).
--
-- A person pends a card until a time. It sits in Pending, out of every agent's
-- way, and comes back by itself at that time to the lane it left:
--   pend_until  when it comes back, UTC, "YYYY-MM-DD HH:MM:SS"
--   pend_from   the lane it left, so it goes back there (an ask goes back to Needs you)
--   pend_by     who pended it
--
-- SQLite cannot widen a CHECK in place, so the table is rebuilt as in 0007:
-- made again under a new name, every row copied, the old one dropped. Nothing
-- references cards by a foreign key (card_log, events and asks carry card_id as
-- plain text), so the drop takes nothing with it.

CREATE TABLE cards_0018 (
  tenant_id   TEXT NOT NULL REFERENCES tenants(id),
  id          TEXT NOT NULL,
  lane        TEXT NOT NULL CHECK (lane IN ('inbox', 'needs', 'progress', 'staging', 'queued', 'pending', 'parked', 'done')),
  ord         REAL NOT NULL DEFAULT 0,
  area        TEXT,
  ref         TEXT,
  owner       TEXT,
  waiting     TEXT,
  title       TEXT NOT NULL,
  detail      TEXT,
  action      TEXT,
  summary     TEXT,
  links_json  TEXT NOT NULL DEFAULT '[]',
  version     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by  TEXT,
  updated_by_kind TEXT CHECK (updated_by_kind IN ('person', 'assistant')),
  priority    TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('urgent', 'high', 'normal', 'low')),
  due         TEXT,
  review_on   TEXT,
  project_id  TEXT,
  role        TEXT,
  pend_until  TEXT,
  pend_from   TEXT,
  pend_by     TEXT,
  PRIMARY KEY (tenant_id, id)
);

INSERT INTO cards_0018 (tenant_id, id, lane, ord, area, ref, owner, waiting, title, detail, action, summary,
  links_json, version, created_at, updated_at, updated_by, updated_by_kind, priority, due, review_on, project_id, role)
SELECT tenant_id, id, lane, ord, area, ref, owner, waiting, title, detail, action, summary,
  links_json, version, created_at, updated_at, updated_by, updated_by_kind, priority, due, review_on, project_id, role FROM cards;

DROP TABLE cards;
ALTER TABLE cards_0018 RENAME TO cards;
CREATE INDEX IF NOT EXISTS cards_lane ON cards (tenant_id, lane, ord);
CREATE INDEX IF NOT EXISTS cards_project ON cards (tenant_id, project_id);

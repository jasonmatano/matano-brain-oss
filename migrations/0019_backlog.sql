-- 0019: Backlog, for ideas that nobody is doing yet (card dc0f3ebb, item 3).
--
-- Parked is for a card that waits on something outside (mail in transit, a client
-- to sign, Google indexing) for a few days. Ideas for later are not that, and they
-- made Parked look like 40 stuck cards. They go to Backlog, which the board keeps
-- folded and does not count as parked.
--
-- The table is rebuilt as in 0007 and 0018 to widen the lane CHECK. Nothing
-- references cards by a foreign key, so the drop takes nothing with it.

CREATE TABLE cards_0019 (
  tenant_id   TEXT NOT NULL REFERENCES tenants(id),
  id          TEXT NOT NULL,
  lane        TEXT NOT NULL CHECK (lane IN ('inbox', 'needs', 'progress', 'staging', 'queued', 'pending', 'parked', 'backlog', 'done')),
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

INSERT INTO cards_0019 (tenant_id, id, lane, ord, area, ref, owner, waiting, title, detail, action, summary,
  links_json, version, created_at, updated_at, updated_by, updated_by_kind, priority, due, review_on, project_id, role, pend_until, pend_from, pend_by)
SELECT tenant_id, id, lane, ord, area, ref, owner, waiting, title, detail, action, summary,
  links_json, version, created_at, updated_at, updated_by, updated_by_kind, priority, due, review_on, project_id, role, pend_until, pend_from, pend_by FROM cards;

DROP TABLE cards;
ALTER TABLE cards_0019 RENAME TO cards;
CREATE INDEX IF NOT EXISTS cards_lane ON cards (tenant_id, lane, ord);
CREATE INDEX IF NOT EXISTS cards_project ON cards (tenant_id, project_id);

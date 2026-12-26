-- 0007: lanes that say who has to act, priority, a due date, and a date to
-- look at a parked card again.
--
-- The five lanes keep their ids, so nothing that already names one breaks, and
-- two are added. What a person sees for each:
--   inbox     Inbox                 filed, nobody has sorted it yet
--   needs     Needs you             stopped until a person acts
--   progress  Working               somebody holds it and has a next step
--   staging   Ready for release     built, waiting on a release or a look
--   queued    Ready                 sorted and could be picked up
--   parked    Parked                not now; `waiting` says why, `review_on` says when to look again
--   done      Done
--
-- SQLite cannot widen a CHECK in place, so the table is rebuilt: made again
-- under a new name, every row copied, the old one dropped. Nothing references
-- cards by a foreign key (card_log and events carry card_id as plain text), so
-- the drop takes nothing with it.

CREATE TABLE cards_0007 (
  tenant_id   TEXT NOT NULL REFERENCES tenants(id),
  id          TEXT NOT NULL,
  lane        TEXT NOT NULL CHECK (lane IN ('inbox', 'needs', 'progress', 'staging', 'queued', 'parked', 'done')),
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
  due         TEXT,                           -- a day, YYYY-MM-DD
  review_on   TEXT,                           -- a parked card's day to look again
  PRIMARY KEY (tenant_id, id)
);

INSERT INTO cards_0007 (tenant_id, id, lane, ord, area, ref, owner, waiting, title, detail, action, summary,
  links_json, version, created_at, updated_at, updated_by, updated_by_kind)
SELECT tenant_id, id, lane, ord, area, ref, owner, waiting, title, detail, action, summary,
  links_json, version, created_at, updated_at, updated_by, updated_by_kind FROM cards;

DROP TABLE cards;
ALTER TABLE cards_0007 RENAME TO cards;
CREATE INDEX IF NOT EXISTS cards_lane ON cards (tenant_id, lane, ord);

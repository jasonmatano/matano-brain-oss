-- 0001: tenants, cards, the append-only work log, and the event record.
--
-- EVERY TABLE BELOW CARRIES tenant_id, and every key that is not a bare
-- sequence starts with it. Nothing reads or writes these tables except through
-- src/db.js, which adds the tenant to every statement and refuses one that does
-- not name it (tests/tenancy.test.mjs).

CREATE TABLE IF NOT EXISTS tenants (
  id          TEXT PRIMARY KEY,               -- a slug: 'acme'
  name        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cards (
  tenant_id   TEXT NOT NULL REFERENCES tenants(id),
  id          TEXT NOT NULL,
  lane        TEXT NOT NULL CHECK (lane IN ('needs', 'progress', 'staging', 'queued', 'done')),
  ord         REAL NOT NULL DEFAULT 0,        -- position within the lane
  area        TEXT,
  ref         TEXT,                           -- an outside reference: a PR, a ticket
  owner       TEXT,                           -- who holds it: a person or an assistant
  waiting     TEXT,                           -- what or whom it is waiting on
  title       TEXT NOT NULL,
  detail      TEXT,
  action      TEXT,                           -- the next thing to do
  summary     TEXT,
  links_json  TEXT NOT NULL DEFAULT '[]',     -- [{label, url}]
  version     INTEGER NOT NULL DEFAULT 1,     -- if_version compares against this
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by  TEXT,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS cards_lane ON cards (tenant_id, lane, ord);

-- APPEND ONLY. No code path updates or deletes a log line.
CREATE TABLE IF NOT EXISTS card_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id),
  card_id     TEXT NOT NULL,
  at          TEXT NOT NULL DEFAULT (datetime('now')),
  text        TEXT NOT NULL,
  actor       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS card_log_card ON card_log (tenant_id, card_id, at);

-- WHO CHANGED WHAT. Opened as 'started' BEFORE the change and closed as 'done'
-- or 'refused' after, so a write that never comes back is already on record.
-- `actor` comes from the session or token, never from the request body.
CREATE TABLE IF NOT EXISTS events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id    TEXT NOT NULL REFERENCES tenants(id),
  card_id      TEXT,
  at           TEXT NOT NULL DEFAULT (datetime('now')),
  actor        TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('create', 'update', 'note', 'import')),
  changes_json TEXT NOT NULL DEFAULT '{}',    -- {field: [before, after]}
  state        TEXT NOT NULL DEFAULT 'started' CHECK (state IN ('started', 'done', 'refused')),
  why          TEXT
);
CREATE INDEX IF NOT EXISTS events_card ON events (tenant_id, card_id, at);

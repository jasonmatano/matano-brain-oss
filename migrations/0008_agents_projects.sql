-- 0008: agents, roles, projects, and a per-workspace settings table.
--
-- An agent is one assistant doing one kind of work: a provider (claude,
-- chatgpt, codex ...), the account it runs under, and the roles it holds. One
-- account can be several agents, and one agent can hold several roles. Its
-- name is what goes in a card's owner. last_seen_at moves when it checks in.
--
-- A project is an outcome several agents share. It owns cards (cards.project_id).
-- Its plan is proposed by an assistant and approved by a person; until then
-- none of its cards can enter Working (src/work.js, src/cards.js).
--
-- settings holds a workspace's own lists (its roles, its businesses) as JSON.
--
-- The events table is rebuilt, as cards was in 0007, because its CHECK on
-- kind has to admit four new kinds and SQLite cannot widen a CHECK in place.
-- Every row and its id are kept. `subject` names what a non-card event is
-- about: 'agent:<name>', 'project:<id>', 'setting:<key>'.

CREATE TABLE IF NOT EXISTS agents (
  tenant_id    TEXT NOT NULL REFERENCES tenants(id),
  id           TEXT NOT NULL,
  name         TEXT NOT NULL,                 -- what a card's owner says
  provider     TEXT NOT NULL CHECK (provider IN ('claude', 'chatgpt', 'codex', 'grok', 'cursor', 'other')),
  account      TEXT,                          -- the login it runs under
  roles_json   TEXT NOT NULL DEFAULT '[]',
  note         TEXT,
  last_seen_at TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  removed_at   TEXT,
  PRIMARY KEY (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS agents_name ON agents (tenant_id, name);

CREATE TABLE IF NOT EXISTS settings (
  tenant_id   TEXT NOT NULL REFERENCES tenants(id),
  key         TEXT NOT NULL,
  value_json  TEXT NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by  TEXT,
  PRIMARY KEY (tenant_id, key)
);

CREATE TABLE IF NOT EXISTS projects (
  tenant_id   TEXT NOT NULL REFERENCES tenants(id),
  id          TEXT NOT NULL,
  title       TEXT NOT NULL,
  brief       TEXT,
  business    TEXT,
  status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'proposed', 'active', 'done', 'parked')),
  priority    TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('urgent', 'high', 'normal', 'low')),
  due         TEXT,
  version     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by  TEXT,
  approved_at TEXT,
  approved_by TEXT,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS project_agents (
  tenant_id   TEXT NOT NULL REFERENCES tenants(id),
  project_id  TEXT NOT NULL,
  agent_id    TEXT NOT NULL,
  role        TEXT,
  PRIMARY KEY (tenant_id, project_id, agent_id)
);

ALTER TABLE cards ADD COLUMN project_id TEXT;
ALTER TABLE cards ADD COLUMN role TEXT;       -- which role should pick it up
CREATE INDEX IF NOT EXISTS cards_project ON cards (tenant_id, project_id);

CREATE TABLE events_0008 (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id    TEXT NOT NULL REFERENCES tenants(id),
  card_id      TEXT,
  at           TEXT NOT NULL DEFAULT (datetime('now')),
  actor        TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('create', 'update', 'note', 'import', 'agent', 'project', 'setting', 'ask')),
  changes_json TEXT NOT NULL DEFAULT '{}',
  state        TEXT NOT NULL DEFAULT 'started' CHECK (state IN ('started', 'done', 'refused')),
  why          TEXT,
  actor_kind   TEXT CHECK (actor_kind IN ('person', 'assistant')),
  subject      TEXT
);
INSERT INTO events_0008 (id, tenant_id, card_id, at, actor, kind, changes_json, state, why, actor_kind)
SELECT id, tenant_id, card_id, at, actor, kind, changes_json, state, why, actor_kind FROM events;
DROP TABLE events;
ALTER TABLE events_0008 RENAME TO events;
CREATE INDEX IF NOT EXISTS events_card ON events (tenant_id, card_id, at);

-- 0011: what the workspace knows. A person's preferences, decisions and rules,
-- and the answers they have already given, kept so that no assistant asks the
-- same thing twice. An answered decision (an ask) is written here by itself;
-- people and assistants add the rest. Nothing is deleted: an entry that no
-- longer holds is retired, and stays on record.

CREATE TABLE IF NOT EXISTS knowledge (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  id              TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('preference', 'decision', 'answer', 'rule', 'fact')),
  question        TEXT,                       -- for an answer: what was asked
  text            TEXT NOT NULL,              -- the thing itself, whole
  topic           TEXT,                       -- a business, a product, a client: what it is about
  source_card_id  TEXT,
  source_ask_id   TEXT,
  created_by      TEXT NOT NULL,
  created_by_kind TEXT CHECK (created_by_kind IN ('person', 'assistant')),
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  retired_at      TEXT,
  retired_by      TEXT,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS knowledge_kind ON knowledge (tenant_id, retired_at, kind, created_at);

-- 0023: the Library, slice 1 of the second brain (card 87536362, the owner approved 4 Dec 2026).
--
-- Work stays on the board as cards, now with a type: problem, feature (a request), todo, ticket (alongside Syncro,
-- which stays the ticket and billing record) or idea. A card filed before this has no type.
--
-- Reference lives in the knowledge table, grown into the Library. New kinds: fix (what fixed a problem or a client
-- issue), sop, runbook, lesson and reference. New columns say what an entry is about (title, client, product, symptom)
-- and, for SOPs and runbooks in slice 2, its steps, owner, review day and the entry it replaces. An entry is still never
-- edited or deleted: a new version is a new row that names the one it supersedes.
--
-- The knowledge table is rebuilt as cards was in 0019 to widen the kind CHECK. Nothing references it by a foreign key.

ALTER TABLE cards ADD COLUMN type TEXT CHECK (type IS NULL OR type IN ('problem', 'feature', 'todo', 'ticket', 'idea'));
UPDATE cards SET type = 'idea' WHERE area = 'Idea' AND type IS NULL;
UPDATE cards SET type = 'problem' WHERE type IS NULL AND (title LIKE 'Problem:%' OR title LIKE 'Board problem:%');
CREATE INDEX IF NOT EXISTS cards_type ON cards (tenant_id, type);

CREATE TABLE knowledge_0023 (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  id              TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('preference', 'decision', 'answer', 'rule', 'fact', 'fix', 'sop', 'runbook', 'lesson', 'reference')),
  question        TEXT,
  text            TEXT NOT NULL,
  topic           TEXT,
  source_card_id  TEXT,
  source_ask_id   TEXT,
  created_by      TEXT NOT NULL,
  created_by_kind TEXT CHECK (created_by_kind IN ('person', 'assistant')),
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  retired_at      TEXT,
  retired_by      TEXT,
  title           TEXT,
  client          TEXT,
  product         TEXT,
  symptom         TEXT,
  steps           TEXT,
  owner           TEXT,
  review_on       TEXT,
  supersedes_id   TEXT,
  PRIMARY KEY (tenant_id, id)
);

INSERT INTO knowledge_0023 (tenant_id, id, kind, question, text, topic, source_card_id, source_ask_id, created_by, created_by_kind, created_at, retired_at, retired_by)
SELECT tenant_id, id, kind, question, text, topic, source_card_id, source_ask_id, created_by, created_by_kind, created_at, retired_at, retired_by FROM knowledge;

DROP TABLE knowledge;
ALTER TABLE knowledge_0023 RENAME TO knowledge;
CREATE INDEX IF NOT EXISTS knowledge_kind ON knowledge (tenant_id, retired_at, kind, created_at);
CREATE INDEX IF NOT EXISTS knowledge_client ON knowledge (tenant_id, client);

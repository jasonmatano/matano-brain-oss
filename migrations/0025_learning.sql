-- 0025: the learning profile (P181, card 6929dee4). Every answer to a "this reads like..." prompt in the capture box,
-- and every kind a person sets on a capture, is kept as one line: the trigger word, the guess, the kind chosen, and
-- whether the person kept their own kind (kept = 1) or took the guess. Lines are never changed or removed.
-- A reset is a line in kind_resets: the word starts over from the newest choice at the time of the reset.

CREATE TABLE IF NOT EXISTS kind_choices (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  word            TEXT NOT NULL,
  guess           TEXT NOT NULL,
  chosen          TEXT NOT NULL,
  kept            INTEGER NOT NULL,
  source          TEXT NOT NULL CHECK (source IN ('prompt', 'sort')),
  text            TEXT NOT NULL,
  created_by      TEXT NOT NULL,
  created_by_kind TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS kind_choices_word ON kind_choices (tenant_id, word, id);

CREATE TABLE IF NOT EXISTS kind_resets (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  word            TEXT NOT NULL,
  after_id        INTEGER NOT NULL,
  created_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

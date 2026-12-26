-- 0009: asks. The only way an assistant puts something in front of a person.
--
-- An ask belongs to a card and stands on its own: a decision with its options
-- and the one recommended, an action with exactly how to do it, or an approval
-- that says what is being approved. src/asks.js refuses one that points
-- somewhere else ("see the log", "Q1 to Q3"), so a person can answer from the
-- queue without opening anything. Answering is a person's alone; when a card's
-- last open ask is answered the card goes back to its owner.

CREATE TABLE IF NOT EXISTS asks (
  tenant_id    TEXT NOT NULL REFERENCES tenants(id),
  id           TEXT NOT NULL,
  card_id      TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('decision', 'action', 'approval')),
  text         TEXT NOT NULL,                 -- the question or instruction, whole
  then_what    TEXT NOT NULL,                 -- what happens once it is answered
  how          TEXT,                          -- action: the steps, one per line. approval: exactly what is approved
  options_json TEXT NOT NULL DEFAULT '[]',    -- decision: [{label, means}], the recommended one first
  because      TEXT,                          -- decision: why the first option is recommended
  state        TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'answered', 'withdrawn')),
  answer       TEXT,
  note         TEXT,
  asked_by     TEXT NOT NULL,
  asked_at     TEXT NOT NULL DEFAULT (datetime('now')),
  answered_by  TEXT,
  answered_at  TEXT,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS asks_open ON asks (tenant_id, state, card_id);

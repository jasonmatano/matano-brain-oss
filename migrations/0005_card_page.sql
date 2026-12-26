-- 0005: who made each change, person or assistant, and instructions.
--
-- actor_kind says whether a person (signed in) or an assistant (a token or an
-- MCP connection) made the change, so a card can say which. NULL on rows from
-- before this migration, which is honest: nobody recorded it then.
--
-- A log line's kind is 'note' or 'instruction'. An instruction is a person
-- telling the assistants what to do on this card; the MCP `inbox` tool lists
-- the ones no assistant has written on the card since. Lines stay append only:
-- an instruction is answered by a later line, never by changing it.

ALTER TABLE cards ADD COLUMN updated_by_kind TEXT CHECK (updated_by_kind IN ('person', 'assistant'));
ALTER TABLE card_log ADD COLUMN actor_kind TEXT CHECK (actor_kind IN ('person', 'assistant'));
ALTER TABLE card_log ADD COLUMN kind TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note', 'instruction'));
ALTER TABLE events ADD COLUMN actor_kind TEXT CHECK (actor_kind IN ('person', 'assistant'));
CREATE INDEX IF NOT EXISTS card_log_kind ON card_log (tenant_id, kind, card_id, id);

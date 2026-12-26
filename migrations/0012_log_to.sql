-- 0012: an instruction can be addressed to one agent. Without it every
-- instruction went to whoever owns the card, so a person could not hand a
-- question to the coordinator from a card somebody else holds. NULL means
-- what it always meant: for the card's owner. Lines are still never changed.

ALTER TABLE card_log ADD COLUMN to_agent TEXT;

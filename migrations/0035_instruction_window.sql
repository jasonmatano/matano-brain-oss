-- P212: the inbox reads only the last 30 days of instruction lines (the owner, 8 Dec).
CREATE INDEX IF NOT EXISTS card_log_instruction ON card_log (tenant_id, at) WHERE kind = 'instruction';

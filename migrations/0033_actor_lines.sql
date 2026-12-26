-- 0033: P206 (card 4b6555ab, 7 Dec). Each new log line counts the writer's lines in the last minute (the rate limit),
-- and that count walked the whole card log. This answers it from the writer's recent lines.
CREATE INDEX IF NOT EXISTS card_log_actor ON card_log (tenant_id, actor, at);

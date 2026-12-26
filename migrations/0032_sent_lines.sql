-- 0032: P205 (card 4b6555ab, 7 Dec). The inbox reads the lines agents sent each other per addressee, from that agent's
-- own last check-in on. Reading from the oldest check-in of all read every agent's lines since a dormant agent's.
CREATE INDEX IF NOT EXISTS card_log_to_agent ON card_log (tenant_id, to_agent, at) WHERE to_agent IS NOT NULL;

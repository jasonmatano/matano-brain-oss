-- 0034: P210 (8 Dec). The daily dormant sweep found each agent's last card write with one GROUP BY over every card
-- event (62 thousand rows on 8 Dec). It now asks per agent, answered from the newest entry of that agent's slice.
CREATE INDEX IF NOT EXISTS events_agent_done ON events (tenant_id, agent, at) WHERE card_id IS NOT NULL AND state = 'done';

-- P197, card 4b6555ab: the board reads the newest events to know whether anything changed since it last built the
-- card list (src/boardcache.js). This index makes that a read of a few rows instead of a walk of every event.
CREATE INDEX IF NOT EXISTS events_newest ON events (tenant_id, id);

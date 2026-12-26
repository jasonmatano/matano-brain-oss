-- 0031: P203 (card 4b6555ab, 7 Dec). Two reads on every watcher poll still walked a whole table.
-- The work log catch-up's oldest event, MIN(at), read every event: events_at answers it from its first entry.
CREATE INDEX IF NOT EXISTS events_at ON events (tenant_id, at);
-- The dormant agents list asks of each dormant agent whether it owns a card not in Done, and walked every card for each.
CREATE INDEX IF NOT EXISTS cards_owner_open ON cards (tenant_id, owner) WHERE lane <> 'done';

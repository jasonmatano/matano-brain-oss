-- 0030: P200 (card 4b6555ab, 7 Dec). The watcher's wake poll read about 2.3 million rows every 30 seconds. The inbox
-- asks, for each line, whether anything on the same card came after it (card_id = ? AND id > ?). With only
-- (tenant_id, id) to go on, that walked every later event in the workspace. These let it read only that card's.
-- The events one holds only what the inbox asks about (done writes by an assistant), so the board's done times keep
-- reading events_done (P196) instead of every event on a card.
CREATE INDEX IF NOT EXISTS events_card_id ON events (tenant_id, card_id, id) WHERE actor_kind = 'assistant' AND state = 'done';
CREATE INDEX IF NOT EXISTS card_log_card_id ON card_log (tenant_id, card_id, id);

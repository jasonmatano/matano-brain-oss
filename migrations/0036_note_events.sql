-- P221: each inbox line finds the note event that wrote it by card and actor, newest first, reading one row.
CREATE INDEX IF NOT EXISTS events_card_note ON events (tenant_id, card_id, actor, at) WHERE kind = 'note';

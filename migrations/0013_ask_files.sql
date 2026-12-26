-- 0013: an ask can show the photos it is about. A decision between three
-- portraits is answered by looking at them, not by finding them in a chat the
-- person cannot see. The ids are files already on the same card.

ALTER TABLE asks ADD COLUMN files_json TEXT;

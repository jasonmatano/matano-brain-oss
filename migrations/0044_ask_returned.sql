-- 0044: which asks the person sent back are still with the assistant (card 27f553b8). Before, that was read from the
-- card's lane, so any other open ask on the card brought a sent-back ask straight back, unanswered. returned_log is the
-- card's newest log line when its owner last gave the card back: a send back written after it is still unanswered.
ALTER TABLE asks ADD COLUMN returned_log INTEGER;
-- Asks in front of the person today stay in front of them.
UPDATE asks SET returned_log = (SELECT MAX(l.id) FROM card_log l WHERE l.tenant_id = asks.tenant_id AND l.card_id = asks.card_id)
 WHERE state = 'open' AND EXISTS (SELECT 1 FROM cards c WHERE c.tenant_id = asks.tenant_id AND c.id = asks.card_id AND c.lane = 'needs');

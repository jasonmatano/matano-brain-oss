-- 0045: the time from which an ask can be done (card d0c637c1). Until then it is not in the person's queue, and a card
-- with nothing else for them is snoozed until it (src/pend.js, snoozeScheduled). UTC. Empty: it can be done now.
ALTER TABLE asks ADD COLUMN not_before TEXT;

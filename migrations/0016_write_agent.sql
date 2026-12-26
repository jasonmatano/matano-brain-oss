-- 0016: which registered agent made a write, when the caller says. Every Claude
-- session on one account writes as the same actor ("sam@example.com via
-- Claude"), so the actor alone cannot tell the sender of an addressed line from
-- the agent it is addressed to, or say which agent asked a person something
-- (card d4021b6c). NULL means what it always meant: the agent is not known.
-- Lines are still never changed.

ALTER TABLE card_log ADD COLUMN agent TEXT;
ALTER TABLE events ADD COLUMN agent TEXT;
ALTER TABLE asks ADD COLUMN agent TEXT;

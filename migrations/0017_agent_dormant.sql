-- 0017: an agent that has gone quiet is dormant, and after a month of that, retired.
--
-- dormant_at is when the daily sweep (src/work.js sweepDormant) found it with no
-- check-in for DORMANT_DAYS (or never checked in, a day after it was made), no open
-- card, no open ask and no unread line addressed to it. A dormant agent is left out
-- of list_agents and the Agents page by default. Dormant for RETIRE_DAYS sets
-- removed_at as well, and dormant_at is kept: removed_at with dormant_at is retired
-- (comes back on its own), removed_at alone is an owner's removal (does not).
-- Checking in, registering, being given a card or being sent a line clears both.
-- Nothing is deleted.

ALTER TABLE agents ADD COLUMN dormant_at TEXT;

-- P196, card 4b6555ab: every board read was costing D1 more than it had to.
--
-- A card in Done shows when it got there and who moved it, read from the event that put it there. Without this
-- index that read walked every event the card ever had, twice, for every card in Done, on every board load.
-- The WHERE here is the same as DONE_EVENT in src/cards.js, so the planner can use it; keep the two in step.
CREATE INDEX IF NOT EXISTS events_done ON events (tenant_id, card_id, id)
  WHERE state = 'done'
  AND (json_extract(changes_json, '$.lane[1]') = 'done' OR (kind = 'create' AND json_extract(changes_json, '$.lane') = 'done'));

-- Agents talking to each other (agentTalk in src/work.js) reads lines addressed to an agent in the last day.
-- It walked every note ever written; this reads only addressed lines, newest first.
CREATE INDEX IF NOT EXISTS card_log_to ON card_log (tenant_id, at) WHERE to_agent IS NOT NULL;

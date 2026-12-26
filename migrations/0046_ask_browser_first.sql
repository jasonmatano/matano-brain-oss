-- 0046: an ask whose steps are done in a website goes to the browser session first (card 613433fc). browser_agent is the
-- session that has it, browser_until (UTC) the time it reaches the person as written if that session has not finished.
-- Both empty: the ask went straight to the person.
ALTER TABLE asks ADD COLUMN browser_agent TEXT;
ALTER TABLE asks ADD COLUMN browser_until TEXT;

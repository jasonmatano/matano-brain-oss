-- 0038: a person can send a proposed plan back with what to change (P243, the owner 19 Dec 2026: "I should be able to
-- submit feedback to it if I need anything changed"). The project keeps the latest request, who sent it and when,
-- and the agent that proposed the plan, so the request goes back to that agent.
ALTER TABLE projects ADD COLUMN plan_feedback TEXT;
ALTER TABLE projects ADD COLUMN plan_feedback_at TEXT;
ALTER TABLE projects ADD COLUMN plan_feedback_by TEXT;
ALTER TABLE projects ADD COLUMN planned_by TEXT;

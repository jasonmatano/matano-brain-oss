-- 0014: the watcher reports in. Nudges reach the sessions only while the
-- watcher on the machine that runs them is polling, so the board keeps its last
-- poll and the agents it can reach, and says plainly when it has gone quiet.
-- Like a token's last use, the poll time is a stamp, not a change to the work:
-- it is written at most once a minute and is not an event.

CREATE TABLE watchers (
  tenant_id     TEXT NOT NULL,
  name          TEXT NOT NULL,
  last_poll_at  TEXT NOT NULL,
  agents_json   TEXT,
  PRIMARY KEY (tenant_id, name)
);

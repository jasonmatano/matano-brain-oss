-- 0010: files on cards. A photo, a video or a PDF belongs to one card, and
-- may belong to one line of that card's log. The bytes live in the workspace's
-- R2 bucket under `<tenant>/<id>`; this row is what says they exist, who put
-- them there and that they have not been removed. Only src/files.js touches
-- the bucket.

CREATE TABLE IF NOT EXISTS files (
  tenant_id        TEXT NOT NULL REFERENCES tenants(id),
  id               TEXT NOT NULL,
  card_id          TEXT NOT NULL,
  log_id           INTEGER,                   -- the log line it was sent with, if any
  name             TEXT NOT NULL,
  type             TEXT NOT NULL,
  size             INTEGER NOT NULL,
  uploaded_by      TEXT NOT NULL,
  uploaded_by_kind TEXT CHECK (uploaded_by_kind IN ('person', 'assistant')),
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  removed_at       TEXT,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS files_card ON files (tenant_id, card_id, created_at);

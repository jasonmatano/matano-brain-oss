-- 0026: unexpected errors (P184, card 7fd9284b). The Worker answers "internal error" without saying why, and its
-- console log is only in the Cloudflare dashboard. Each unexpected error is kept here: when, the method, the path
-- (never the query string), and what was thrown, cut short. An Engineer's check_in lists the last day of them.
-- Lines are never changed or removed by the Worker.

CREATE TABLE IF NOT EXISTS errors (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  method          TEXT NOT NULL,
  path            TEXT NOT NULL,
  message         TEXT NOT NULL,
  stack           TEXT,
  at              TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS errors_at ON errors (tenant_id, at);

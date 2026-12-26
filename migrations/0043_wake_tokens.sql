-- 0043: a token for the watcher that reaches only the wake check (card de5303f0, the owner 25 Dec 2026: bring the
-- watcher back). Until now it needed a "cards" token, which can read and change every card, kept on the machine.
-- SQLite cannot change a CHECK in place, so api_tokens is rebuilt with every row kept as it was, as in 0037.

CREATE TABLE api_tokens_new (
  tenant_id     TEXT NOT NULL REFERENCES tenants(id),
  id            TEXT NOT NULL,
  token_hash    TEXT NOT NULL,
  email         TEXT NOT NULL,
  label         TEXT,
  scope         TEXT NOT NULL CHECK (scope IN ('cards', 'export', 'wake')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  created_by    TEXT NOT NULL,
  last_used_at  TEXT,
  revoked_at    TEXT,
  PRIMARY KEY (tenant_id, id)
);
INSERT INTO api_tokens_new (tenant_id, id, token_hash, email, label, scope, created_at, created_by, last_used_at, revoked_at)
  SELECT tenant_id, id, token_hash, email, label, scope, created_at, created_by, last_used_at, revoked_at FROM api_tokens;
DROP TABLE api_tokens;
ALTER TABLE api_tokens_new RENAME TO api_tokens;
CREATE UNIQUE INDEX IF NOT EXISTS api_tokens_hash ON api_tokens (tenant_id, token_hash);

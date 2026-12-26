-- 0003: per-assistant API tokens.
--
-- A token belongs to one member whose role is assistant, and is kept as the
-- SHA-256 of its secret: the secret is shown once, when it is made. Scope
-- 'cards' reads and writes cards; scope 'export' reads the export and nothing else.

CREATE TABLE IF NOT EXISTS api_tokens (
  tenant_id     TEXT NOT NULL REFERENCES tenants(id),
  id            TEXT NOT NULL,                -- a short public handle, for listing and revoking
  token_hash    TEXT NOT NULL,
  email         TEXT NOT NULL,                -- the assistant member it acts as
  label         TEXT,
  scope         TEXT NOT NULL CHECK (scope IN ('cards', 'export')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  created_by    TEXT NOT NULL,
  last_used_at  TEXT,
  revoked_at    TEXT,
  PRIMARY KEY (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS api_tokens_hash ON api_tokens (tenant_id, token_hash);

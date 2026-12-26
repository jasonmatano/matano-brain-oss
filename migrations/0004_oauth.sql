-- 0004: OAuth for the MCP connector (P5).
--
-- Clients are not stored: a client_id is the client's own registration (its
-- name and redirect URIs) encoded, and checked again at every authorize. That
-- is what open dynamic registration amounts to anyway, and PKCE is what binds
-- a code to the client that asked for it. Codes and tokens are kept as SHA-256
-- hashes, per tenant, and every token acts as the person who approved it.

CREATE TABLE IF NOT EXISTS oauth_codes (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  code_hash       TEXT NOT NULL,
  email           TEXT NOT NULL,              -- the person who approved
  client_name     TEXT NOT NULL,
  client_id_hash  TEXT NOT NULL,
  redirect_uri    TEXT NOT NULL,
  challenge       TEXT NOT NULL,              -- PKCE S256
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at      TEXT NOT NULL,
  used_at         TEXT,
  PRIMARY KEY (tenant_id, code_hash)
);

CREATE TABLE IF NOT EXISTS oauth_tokens (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  token_hash      TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
  grant_id        TEXT NOT NULL,              -- one approval; revoking it ends every token it made
  email           TEXT NOT NULL,
  client_name     TEXT NOT NULL,
  client_id_hash  TEXT NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at      TEXT NOT NULL,
  revoked_at      TEXT,
  PRIMARY KEY (tenant_id, token_hash)
);
CREATE INDEX IF NOT EXISTS oauth_tokens_grant ON oauth_tokens (tenant_id, grant_id);

-- 0002: members, sign-in links, sessions, and the sign-in record.
--
-- Every table carries tenant_id and is reached only through src/db.js.
-- Tokens are never stored: a link and a session are kept as the SHA-256 of
-- the secret, so a copy of this database signs nobody in.

CREATE TABLE IF NOT EXISTS members (
  tenant_id   TEXT NOT NULL REFERENCES tenants(id),
  email       TEXT NOT NULL,                  -- lower case
  name        TEXT,
  role        TEXT NOT NULL CHECK (role IN ('owner', 'member', 'assistant')),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  removed_at  TEXT,
  PRIMARY KEY (tenant_id, email)
);

CREATE TABLE IF NOT EXISTS signin_links (
  tenant_id   TEXT NOT NULL REFERENCES tenants(id),
  token_hash  TEXT NOT NULL,
  email       TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  PRIMARY KEY (tenant_id, token_hash)
);
CREATE INDEX IF NOT EXISTS signin_links_email ON signin_links (tenant_id, email, created_at);

CREATE TABLE IF NOT EXISTS sessions (
  tenant_id   TEXT NOT NULL REFERENCES tenants(id),
  token_hash  TEXT NOT NULL,
  email       TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT,
  PRIMARY KEY (tenant_id, token_hash)
);

-- Opened as 'started' before the write and closed after, like events.
CREATE TABLE IF NOT EXISTS auth_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id),
  at          TEXT NOT NULL DEFAULT (datetime('now')),
  email       TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('link', 'signin', 'signout', 'member', 'token')),
  state       TEXT NOT NULL DEFAULT 'started' CHECK (state IN ('started', 'done', 'refused')),
  why         TEXT
);
CREATE INDEX IF NOT EXISTS auth_events_at ON auth_events (tenant_id, at);

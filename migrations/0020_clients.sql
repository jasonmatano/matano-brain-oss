-- 0020: client work on the board (P88).
--
-- A client is a firm enrolled in the CRM. The Brain keeps only a link to it: the
-- key (the CRM domain, usually), a name, the CRM domain and the Syncro customer id.
-- Each card can name the client its work is for, so client work is tracked here.

CREATE TABLE IF NOT EXISTS clients (
  tenant_id          TEXT NOT NULL REFERENCES tenants(id),
  key                TEXT NOT NULL,
  name               TEXT NOT NULL,
  crm_domain         TEXT,
  syncro_customer_id INTEGER,
  updated_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by         TEXT,
  PRIMARY KEY (tenant_id, key)
);

ALTER TABLE cards ADD COLUMN client TEXT;
CREATE INDEX IF NOT EXISTS cards_client ON cards (tenant_id, client);

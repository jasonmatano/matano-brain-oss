-- 0024: the Ideas section grows (P180, card fd3f746b, the owner approved 5 Dec 2026: "Build all three").
--
-- A card can have a theme (used for ideas: one of the workspace's businesses, Personal, or one typed),
-- so the Ideas map has one branch per theme. Two ideas can be linked as related. A link is never removed, like the
-- card log; linking the same two again does nothing.

ALTER TABLE cards ADD COLUMN theme TEXT;

CREATE TABLE IF NOT EXISTS idea_links (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  a               TEXT NOT NULL,
  b               TEXT NOT NULL,
  created_by      TEXT NOT NULL,
  created_by_kind TEXT,
  agent           TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, a, b)
);

-- 0039: a workspace has a time zone (project afec3d3d). Until now the code fixed every workspace to Eastern time, so
-- each one that exists keeps it, and no day, note or log moves. A workspace made after this starts on UTC until its
-- owner sets one.
INSERT OR IGNORE INTO settings (tenant_id, key, value_json, updated_by)
  SELECT id, 'timezone', '"America/New_York"', 'migration 0039' FROM tenants;

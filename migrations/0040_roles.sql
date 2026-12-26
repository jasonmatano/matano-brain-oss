-- 0040: a workspace that never edited its roles keeps the list it had (project afec3d3d). The roles a new workspace
-- starts with are now a shorter, general list (src/work.js DEFAULT_ROLES). A list an owner saved is left as it is.
INSERT OR IGNORE INTO settings (tenant_id, key, value_json, updated_by)
  SELECT id, 'roles', '["Coordinator","Engineer","Marketing","Outreach and prospecting","New client acquisition","Sales and CRM","Client troubleshooting","Support and ticketing","Operations","Browser work","Reviewer"]', 'migration 0040' FROM tenants;

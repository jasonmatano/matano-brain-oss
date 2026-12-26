-- 0022: a project can name the coordinator who plans it (P125, card 9fb04b4f, audit item 13). Empty means any
-- coordinator, as before.
ALTER TABLE projects ADD COLUMN coordinator TEXT;

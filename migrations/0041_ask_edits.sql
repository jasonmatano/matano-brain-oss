-- 0041: a corrected ask changes in place instead of being withdrawn and asked again (project afec3d3d, the usage
-- review: 46% of asks were withdrawn). edited_at is the version the person's page must have seen for their answer to
-- count; thread_json is what was said when it was sent back, and the replies, shown under the ask.
ALTER TABLE asks ADD COLUMN edited_at TEXT;
ALTER TABLE asks ADD COLUMN thread_json TEXT;

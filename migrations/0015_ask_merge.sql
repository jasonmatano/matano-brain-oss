-- 0015: a release ask names the pull request it merges (P68). {repo, pr, sha} as JSON, on approval asks only.
-- On Approve the Brain merges that pull request at that commit; see src/merge.js.

ALTER TABLE asks ADD COLUMN merge_json TEXT;

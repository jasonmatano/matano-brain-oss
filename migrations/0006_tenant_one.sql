-- 0006: nothing, on purpose. It used to create the first install's own workspace and its
-- owner, which put that owner in every new install. A new install now names its
-- first workspace and owner in its settings (src/firstrun.js). The databases
-- that already ran this file keep their rows, and it never runs on them again.
SELECT 1;

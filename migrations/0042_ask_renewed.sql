-- 0042: when an assistant last said an open ask is still needed (project afec3d3d, the usage review: two asks had
-- waited 10 and 19 days). Counted from here instead of the day it was asked (src/oldasks.js).
ALTER TABLE asks ADD COLUMN renewed_at TEXT;

-- Landing on a workstream's integration branch: the branch a card job is cut
-- from and fast-forwards when it finishes, and the one it landed on.
ALTER TABLE squad_jobs ADD COLUMN base TEXT;
ALTER TABLE squad_jobs ADD COLUMN landed_on TEXT;

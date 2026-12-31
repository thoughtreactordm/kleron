-- Additive only: existing rows are not changed (their first_pass verdicts
-- predate trustworthy checks). New rows fill `calls` at insert; `checked`
-- is set when a real post-write gate verdict lands for the job.

ALTER TABLE delegate_routes ADD COLUMN checked INTEGER;
ALTER TABLE delegate_routes ADD COLUMN calls INTEGER;

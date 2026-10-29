-- Run-scoped overrides from a supervisor turn (spec-familiar-summary S10,
-- §4.5): a JSON RunOverrides. A run's resume runs copy it; nothing else reads
-- it, so it expires when the run's resume chain ends.
ALTER TABLE runs ADD COLUMN overrides TEXT;

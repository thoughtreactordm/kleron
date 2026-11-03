-- Chain scheduler (WS31-40, spec-familiar-chains §4.8): when you paused a chain.
-- A paused chain finishes its current step, then waits until you resume it.
ALTER TABLE chains ADD COLUMN paused_at INTEGER;

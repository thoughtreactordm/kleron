-- Scheduler state (WS31-18, spec-familiar §5.4): one row per schedule source.
-- `last_slot_at` is the latest slot the source has dealt with (fired, offered
-- or skipped), so a missed slot is one after it and at or before now.
-- `last_result` is `ok`, `error: …`, `offered`, `skipped`, or `off` / `paused`
-- while the slots it misses are to be skipped rather than caught up.
CREATE TABLE IF NOT EXISTS schedule_state (
  source_id TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT '',
  last_slot_at INTEGER,
  last_fired_at INTEGER,
  last_result TEXT,
  -- A catch-up waiting in the inbox (`offerCatchUp`): its latest missed slot.
  offer_slot_at INTEGER,
  offered_at INTEGER
);

-- MandateSchedule's single weekdays/times pair became a list of jobs. P1 never
-- wrote times from the UI, so a stored pair is a default and maps to no jobs.
UPDATE mandates
SET schedule = json_set(json_remove(schedule, '$.weekdays', '$.times'), '$.jobs', json('[]'))
WHERE schedule IS NOT NULL AND json_valid(schedule) AND json_type(schedule, '$.jobs') IS NULL;

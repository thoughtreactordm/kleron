-- Schedule triggers (spec-familiar-squad §2, §4, WS37-18): the ported
-- scheduler's state, one row per Familiar and schedule
-- (`squad:<familiar>:<days> <HH:MM>`). Shaped like the old familiar.db's
-- `schedule_state` (002 + 027) so the same scheduler runs on it. `last_slot_at`
-- is the latest slot dealt with, so a slot fires once across restarts and sleep.
CREATE TABLE squad_schedules (
  source_id TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT '',
  last_slot_at INTEGER,
  last_fired_at INTEGER,
  last_result TEXT,
  offer_slot_at INTEGER,
  offered_at INTEGER,
  paused INTEGER NOT NULL DEFAULT 0
);

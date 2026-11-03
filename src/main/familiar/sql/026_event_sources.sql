-- Event sources (WS31-76, spec-familiar-p3 P6–P8, §4.4, §5). Replaces the old
-- Watchers design. Each source a project access switches on (a JSON array of
-- source ids on `project_access.event_sources`, null is none) is polled on the
-- host pump.
--
-- event_state: one row per source and project. `cursor` is the source's own
-- JSON, `etag` its last ETag, and `backoff_until` when it polls next: it backs
-- off while idle. `parked` says why a source stopped (gh signed out); it is
-- re-checked on a slower beat and cleared once it passes.
--
-- event_seen: dedupe by (source, project, key). `request_id` is the request
-- the event opened or folded into; null while it waits out a quiet period,
-- when `event` holds it to open later. `settled_at` is set once a later event
-- settled it (a re-run that passed).

ALTER TABLE project_access ADD COLUMN event_sources TEXT;

CREATE TABLE IF NOT EXISTS event_state (
  source TEXT NOT NULL,
  project_root TEXT NOT NULL,
  cursor TEXT,
  etag TEXT,
  last_polled_at INTEGER,
  backoff_until INTEGER,
  parked TEXT,
  PRIMARY KEY (source, project_root)
);

CREATE TABLE IF NOT EXISTS event_seen (
  source TEXT NOT NULL,
  project_root TEXT NOT NULL,
  key TEXT NOT NULL,
  request_id TEXT,
  event TEXT,
  at INTEGER NOT NULL,
  settled_at INTEGER,
  PRIMARY KEY (source, project_root, key)
);
CREATE INDEX IF NOT EXISTS idx_event_seen_held ON event_seen (source, project_root, request_id);

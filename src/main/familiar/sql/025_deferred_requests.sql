-- Deferred requests (WS31-74, spec-familiar-p3 P3, §4.2, §5). A request the
-- owner asked for at a later time ("tonight at 11") waits as a `scheduled`
-- request card until `at`, when a one-slot scheduler source opens its first
-- supervisor turn and sets `fired_at`. Cancelling deletes the row.

CREATE TABLE IF NOT EXISTS deferred_requests (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  access_id TEXT NOT NULL,
  directive_id TEXT NOT NULL,
  text TEXT NOT NULL,
  at INTEGER NOT NULL,
  fired_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deferred_requests_pending ON deferred_requests (fired_at, at);

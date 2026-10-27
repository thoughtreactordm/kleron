-- Model catalog refresh (WS31-22, spec-familiar §12 P2). One row per weekly
-- refresh: the merged snapshot it stored (a source that failed keeps its last
-- good read), every static gap it saw, and what it reported against the row
-- before it: changes, new gaps and the sources it couldn't read. The store
-- keeps the newest few rows.
CREATE TABLE IF NOT EXISTS catalog_refreshes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  taken_at INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  gaps TEXT NOT NULL DEFAULT '[]',
  report TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_catalog_refreshes_taken ON catalog_refreshes (taken_at);

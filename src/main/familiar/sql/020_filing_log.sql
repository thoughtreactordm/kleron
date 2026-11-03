-- Filing (WS31-58, spec-familiar-sidekick SK7, §4.4). Every time a request is
-- filed under a directive, or moved to another: who did it (`by`, a
-- RequestFiling['by']) and when. Kept to tune purposes later; nothing learns
-- from it. `from_directive` is null on a request's first filing.

CREATE TABLE IF NOT EXISTS filing_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL,
  from_directive TEXT,
  to_directive TEXT NOT NULL,
  by TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_filing_log_request ON filing_log (request_id, at);

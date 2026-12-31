-- Post-write checks a finished job is still owed: what it wrote and what its
-- verdict needs, as JSON. A row goes when the verdict is in, so any left at
-- startup were cut off by the app closing.

CREATE TABLE delegate_owed_checks (
  job_id TEXT PRIMARY KEY,
  data   TEXT NOT NULL
);

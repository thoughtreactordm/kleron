-- The morning brief (spec-familiar-squad R22, U34–U36): the last reply of each
-- cross-space brief job, kept whole (a job's checkpoint is cut at 2,000
-- characters). The Hub pins today's; Discord and ntfy get it once, when it lands.
CREATE TABLE squad_briefs (
  job_id TEXT PRIMARY KEY,
  familiar TEXT NOT NULL,
  chat_id TEXT,
  body TEXT NOT NULL,
  at INTEGER NOT NULL
);

CREATE INDEX squad_briefs_at ON squad_briefs (at);

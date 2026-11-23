-- The squad's jobs (spec-familiar-squad §4, §10 `Job`): enough to resume after
-- a quit and, later, to hand a job to a Detached Space (R15).
CREATE TABLE squad_jobs (
  id TEXT PRIMARY KEY,
  familiar TEXT NOT NULL,
  space_id TEXT NOT NULL,
  card_id TEXT,
  trigger TEXT NOT NULL,          -- JSON: SquadTrigger | 'message'
  title TEXT NOT NULL,
  brief TEXT NOT NULL,
  branch TEXT NOT NULL,
  worktree TEXT,
  chat_id TEXT,
  state TEXT NOT NULL,
  wait_reason TEXT,
  parked_by TEXT,
  checkpoint TEXT,                -- JSON: { summary, at }
  pr_url TEXT,
  brand TEXT,
  cost_usd REAL NOT NULL DEFAULT 0,
  cost_base_usd REAL NOT NULL DEFAULT 0,
  paid INTEGER NOT NULL DEFAULT 0,
  tries INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  ended_at INTEGER
);

CREATE INDEX squad_jobs_state ON squad_jobs (state, created_at);

-- What is paused (U18): '*' for the whole squad, else a Familiar id.
CREATE TABLE squad_pauses (
  target TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);

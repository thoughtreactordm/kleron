-- Familiar store (WS31-7, spec-familiar §5.3): userData/familiar/familiar.db.
-- User-level, never in a repo (D3, §9). JSON columns hold the shapes in
-- shared/familiar/types.ts.

-- The one Familiar: a single row.
CREATE TABLE IF NOT EXISTS familiar (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mandates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('project', 'personal')),
  project_root TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'paused')),
  body TEXT NOT NULL DEFAULT '',
  schedule TEXT,
  allowance TEXT NOT NULL,
  routing_profile TEXT,
  policy_overrides TEXT NOT NULL DEFAULT '{}',
  channels TEXT NOT NULL DEFAULT '["desktop"]',
  approved_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- One personal mandate per Familiar.
CREATE UNIQUE INDEX IF NOT EXISTS idx_mandates_personal ON mandates (kind) WHERE kind = 'personal';

-- Personal goals only; project goals are kanban cards.
CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY,
  mandate_id TEXT NOT NULL REFERENCES mandates (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('open', 'done', 'dropped')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_goals_mandate ON goals (mandate_id);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  mandate_id TEXT NOT NULL REFERENCES mandates (id) ON DELETE CASCADE,
  run_trigger TEXT NOT NULL,
  goal_ref TEXT,
  state TEXT NOT NULL CHECK (
    state IN ('queued', 'running', 'waiting-approval', 'parked', 'done', 'failed', 'interrupted')
  ),
  worktree TEXT,
  recovery TEXT,
  cost_usd REAL NOT NULL DEFAULT 0,
  summary TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_runs_mandate ON runs (mandate_id, created_at);
CREATE INDEX IF NOT EXISTS idx_runs_state ON runs (state);

-- Compact StreamEvents per run, capped per run by the store.
CREATE TABLE IF NOT EXISTS run_events (
  run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  at INTEGER NOT NULL,
  event TEXT NOT NULL,
  PRIMARY KEY (run_id, seq)
);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  action_class TEXT NOT NULL,
  brand TEXT NOT NULL,
  tool TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  grant_spec TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'expired')),
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  deliveries TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_approvals_status ON approvals (status);
CREATE INDEX IF NOT EXISTS idx_approvals_run ON approvals (run_id);

-- Familiar's private memory, per mandate.
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  mandate_id TEXT NOT NULL REFERENCES mandates (id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notes_mandate ON notes (mandate_id, created_at);

-- Spend and quota draw per mandate per local day.
CREATE TABLE IF NOT EXISTS ledger (
  mandate_id TEXT NOT NULL REFERENCES mandates (id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  runs INTEGER NOT NULL DEFAULT 0,
  spend_usd REAL NOT NULL DEFAULT 0,
  quota_draw TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (mandate_id, day)
);

CREATE TABLE IF NOT EXISTS briefs (
  day TEXT PRIMARY KEY,
  markdown TEXT NOT NULL,
  sources TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);

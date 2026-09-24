-- Route log (WS23-9): one row per delegate job at a terminal state. Global
-- (userData/delegate/routes.db) because the daily budget spans projects.
-- No task content beyond prompt_head.

CREATE TABLE IF NOT EXISTS delegate_routes (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  project_id TEXT,
  conv_id TEXT NOT NULL,
  job_id TEXT NOT NULL,
  source TEXT NOT NULL,
  decision_transport TEXT,
  decision_ms INTEGER,
  decision_cost_usd REAL,
  task_class TEXT,
  complexity INTEGER,
  flags TEXT,
  confidence REAL,
  base_tier TEXT,
  final_tier TEXT,
  model TEXT NOT NULL,
  hops TEXT,
  outcome TEXT NOT NULL,
  cost_usd REAL NOT NULL DEFAULT 0,
  cost_unknown INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL,
  prompt_head TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_delegate_routes_created_at ON delegate_routes (created_at);
CREATE INDEX IF NOT EXISTS idx_delegate_routes_conv_id ON delegate_routes (conv_id);

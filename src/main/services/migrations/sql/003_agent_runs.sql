-- C2: persist AgentRun aggregates linked to conversations.
--
-- One run per conversation (the run's identity IS its conversation), so
-- conversation_id is the primary key. The FK ON DELETE CASCADE means deleting a
-- conversation drops its run aggregate with it — no orphaned run history.

CREATE TABLE agent_runs (
  conversation_id TEXT    PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  agent_label     TEXT    NOT NULL DEFAULT '',
  agent_icon      TEXT,
  worktree_id     TEXT,
  branch          TEXT    NOT NULL DEFAULT '(main)',
  status          TEXT    NOT NULL DEFAULT 'done',
  cost_usd        REAL    NOT NULL DEFAULT 0,
  turn_count      INTEGER NOT NULL DEFAULT 0,
  files_changed   INTEGER NOT NULL DEFAULT 0,
  started_at      TEXT,
  updated_at      TEXT
);

CREATE INDEX idx_agent_runs_updated ON agent_runs(updated_at DESC);

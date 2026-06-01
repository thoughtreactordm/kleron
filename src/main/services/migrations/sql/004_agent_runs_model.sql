-- Support per-model runs. A run is now keyed by (conversation_id, model) rather
-- than conversation_id alone, so switching model mid-conversation yields a
-- distinct run (the previous model's run is preserved as history). Adds the
-- `model` column and widens the primary key. SQLite can't alter a primary key
-- in place, so we rebuild the table; existing rows carry model = '' (legacy,
-- pre-model runs) and are preserved rather than dropped.

ALTER TABLE agent_runs RENAME TO agent_runs_old;

CREATE TABLE agent_runs (
  conversation_id TEXT    NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  model           TEXT    NOT NULL DEFAULT '',
  agent_label     TEXT    NOT NULL DEFAULT '',
  agent_icon      TEXT,
  worktree_id     TEXT,
  branch          TEXT    NOT NULL DEFAULT '(main)',
  status          TEXT    NOT NULL DEFAULT 'done',
  cost_usd        REAL    NOT NULL DEFAULT 0,
  turn_count      INTEGER NOT NULL DEFAULT 0,
  files_changed   INTEGER NOT NULL DEFAULT 0,
  started_at      TEXT,
  updated_at      TEXT,
  PRIMARY KEY (conversation_id, model)
);

INSERT INTO agent_runs (
  conversation_id, model, agent_label, agent_icon, worktree_id, branch, status,
  cost_usd, turn_count, files_changed, started_at, updated_at
)
SELECT conversation_id, '', agent_label, agent_icon, worktree_id, branch, status,
       cost_usd, turn_count, files_changed, started_at, updated_at
FROM agent_runs_old;

-- Dropping the old table also drops its idx_agent_runs_updated index, freeing the
-- name to recreate on the new table.
DROP TABLE agent_runs_old;

CREATE INDEX idx_agent_runs_updated ON agent_runs(updated_at DESC);

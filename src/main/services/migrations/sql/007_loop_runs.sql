-- LM-04: durable Ouro run + iteration state (survives app restart).
--
-- Lives in the per-project chat.db (same connection/migration runner as
-- conversations / agent_runs / task_worktrees). Graph definitions stay
-- git-tracked under `.kleron/loops/*.ouro.json` (LM-03); only the live cursor
-- and iteration history are SQLite.

CREATE TABLE loop_runs (
  id                      TEXT    PRIMARY KEY,
  graph_id                TEXT    NOT NULL,
  status                  TEXT    NOT NULL DEFAULT 'idle'
                          CHECK (status IN (
                            'idle', 'running', 'paused', 'awaiting-remote',
                            'done', 'failed', 'killed'
                          )),
  iteration               INTEGER NOT NULL DEFAULT 0,
  budget_tokens           INTEGER NOT NULL DEFAULT 0,
  budget_cost_usd         REAL    NOT NULL DEFAULT 0,
  budget_wall_clock_ms    INTEGER NOT NULL DEFAULT 0,
  active_node_id          TEXT,
  pause_reason            TEXT,
  error                   TEXT,
  pending_exec_handle_id  TEXT,
  created_at              TEXT    NOT NULL,
  updated_at              TEXT    NOT NULL,
  started_at              TEXT,
  ended_at                TEXT
);

CREATE INDEX idx_loop_runs_graph ON loop_runs(graph_id, updated_at DESC);
CREATE INDEX idx_loop_runs_status ON loop_runs(status, updated_at DESC);

CREATE TABLE loop_iterations (
  id              TEXT    PRIMARY KEY,
  run_id          TEXT    NOT NULL REFERENCES loop_runs(id) ON DELETE CASCADE,
  iteration       INTEGER NOT NULL,
  node_id         TEXT    NOT NULL,
  node_kind       TEXT    NOT NULL,
  started_at      TEXT    NOT NULL,
  ended_at        TEXT,
  status          TEXT    NOT NULL
                  CHECK (status IN (
                    'running', 'done', 'failed', 'cancelled', 'awaiting-remote'
                  )),
  executor_id     TEXT,
  output          TEXT,
  summary         TEXT,
  tokens_used     INTEGER,
  cost_usd        REAL,
  exit_code       INTEGER,
  files_changed   TEXT,   -- JSON string[]
  verdict         TEXT,
  reason          TEXT,
  error           TEXT
);

CREATE INDEX idx_loop_iterations_run ON loop_iterations(run_id, started_at ASC);
CREATE INDEX idx_loop_iterations_run_iter ON loop_iterations(run_id, iteration, started_at ASC);

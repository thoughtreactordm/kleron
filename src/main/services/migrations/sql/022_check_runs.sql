-- WS43-7: check runs (spec-spec-to-ship §v1 F Runner). One row per run: the
-- record as JSON (per-check results, digest) and a capped tail of each
-- check's output, beside the task-worktree bindings in the project chat.db.
-- The full output lives in memory only.

CREATE TABLE check_runs (
  id          TEXT PRIMARY KEY,
  dir         TEXT NOT NULL,
  card_id     TEXT,
  stage       TEXT NOT NULL,
  status      TEXT NOT NULL,
  started_at  INTEGER NOT NULL,
  data        TEXT NOT NULL,
  output_tail TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX idx_check_runs_card ON check_runs(card_id, started_at DESC);
CREATE INDEX idx_check_runs_dir ON check_runs(dir, started_at DESC);

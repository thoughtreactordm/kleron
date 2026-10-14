-- Code churn per run (WS9-28): files and lines a worktree run changed since its
-- branch point, uncommitted edits included. Kept after the worktree is merged or
-- discarded. Null means the run ran in the main checkout or predates this
-- migration, so the panel shows "—" rather than zero.

ALTER TABLE agent_runs ADD COLUMN diff_files INTEGER;
ALTER TABLE agent_runs ADD COLUMN lines_added INTEGER;
ALTER TABLE agent_runs ADD COLUMN lines_removed INTEGER;

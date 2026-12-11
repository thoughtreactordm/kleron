-- WS43-8: pending plans (spec-spec-to-ship §v1 B-lite, K43). One row per
-- planning card: the proposal `kleron_plan_propose` handed over, with the
-- anchors it wrote, as JSON, until the owner approves or rejects it. A second
-- proposal for the card replaces the row. Beside the task-worktree bindings in
-- the project chat.db: app-local state, never card frontmatter.

CREATE TABLE pending_plans (
  task_id     TEXT PRIMARY KEY,
  plan_id     TEXT NOT NULL,
  proposed_at INTEGER NOT NULL,
  data        TEXT NOT NULL
);

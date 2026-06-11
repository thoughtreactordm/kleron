-- Card ↔ worktree bindings (D1). Persists which kanban task a given agent
-- worktree is working on, app-locally — binding state must NEVER live in card
-- frontmatter (that file is git-tracked and Obsidian-owned). One binding per
-- task (task_id is the PK), looked up by worktree_id on a merge to drive the
-- merge→done automation. conversation_id is optional context (the chat that
-- kicked the worktree off); it is intentionally NOT a FK — a binding can
-- outlive or precede its conversation row, and pruning is driven by the live
-- git worktree list, not by cascade.

CREATE TABLE task_worktrees (
  task_id         TEXT PRIMARY KEY,
  worktree_id     TEXT NOT NULL,
  conversation_id TEXT,
  created_at      TEXT NOT NULL
);

CREATE INDEX idx_task_worktrees_worktree ON task_worktrees(worktree_id);

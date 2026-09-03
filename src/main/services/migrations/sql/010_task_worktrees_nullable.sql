-- WS1-15: allow chat-only checkouts. A binding can now record a card↔chat
-- assignment with no isolated git worktree, represented by a NULL worktree_id.
-- SQLite cannot drop a NOT NULL constraint in place, so rebuild the table and
-- copy the existing rows over. task_id stays the PK (one binding per card),
-- conversation_id was already nullable, and the worktree index is recreated.

CREATE TABLE task_worktrees_new (
  task_id         TEXT PRIMARY KEY,
  worktree_id     TEXT,
  conversation_id TEXT,
  created_at      TEXT NOT NULL
);

INSERT INTO task_worktrees_new (task_id, worktree_id, conversation_id, created_at)
  SELECT task_id, worktree_id, conversation_id, created_at FROM task_worktrees;

DROP TABLE task_worktrees;

ALTER TABLE task_worktrees_new RENAME TO task_worktrees;

CREATE INDEX idx_task_worktrees_worktree ON task_worktrees(worktree_id);
CREATE INDEX idx_task_worktrees_conversation ON task_worktrees(conversation_id);

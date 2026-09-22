-- Persist subagent task registry entries (the chat transcript's retained
-- subagent cards) so they survive a reload — mirrors agent_runs (003/004) but
-- keyed by (conversationId, taskId) since a conversation can spawn many
-- subagents. `data` carries the full `{ task, steps }` snapshot as JSON: a
-- subagent's shape (BackgroundTask + SubagentStep[]) is defined once in
-- shared/streamEvents.ts and evolves there, so this table stores it opaquely
-- rather than duplicating its columns.
--
-- FK ON DELETE CASCADE: deleting a conversation drops its subagent runs with
-- it, same as agent_runs and messages — deleteConversation/pruneConversations
-- are bare `DELETE FROM conversations` with `PRAGMA foreign_keys = ON`, so no
-- explicit cleanup code is needed here.

CREATE TABLE subagent_runs (
  conversationId TEXT    NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  taskId         TEXT    NOT NULL,
  data           TEXT    NOT NULL,
  updatedAt      INTEGER NOT NULL,
  PRIMARY KEY (conversationId, taskId)
);

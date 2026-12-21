-- WS62-1: compaction checkpoints and a per-conversation compaction count
-- (spec-chat-compaction CC2, CC6, §3.3). A checkpoint points at the last message
-- it folds (`up_to_message_id`) instead of deleting history. Times are epoch ms,
-- as in chat_groups. `handoff_from_id` already exists (026).

CREATE TABLE IF NOT EXISTS chat_compaction_checkpoints (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  up_to_message_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  trigger TEXT NOT NULL DEFAULT 'auto',
  pre_tokens INTEGER,
  post_tokens INTEGER,
  model TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_compaction_checkpoints_conv
  ON chat_compaction_checkpoints(conversation_id, created_at DESC);

ALTER TABLE conversations ADD COLUMN compaction_count INTEGER NOT NULL DEFAULT 0;

-- WS57-1: Per-project chat groups and conversation group membership (spec-agents-panel-3 §3, AP1).
-- Deleting a group ungroups its conversations via ON DELETE SET NULL.

CREATE TABLE IF NOT EXISTS chat_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon_kind TEXT NOT NULL DEFAULT 'lucide',
  icon_value TEXT NOT NULL DEFAULT 'i-lucide-folder',
  color TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  collapsed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

ALTER TABLE conversations ADD COLUMN group_id TEXT REFERENCES chat_groups(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_conversations_group_id ON conversations(group_id);

CREATE TABLE IF NOT EXISTS hub_missions (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  title TEXT NOT NULL,
  goal TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  auto_resume INTEGER NOT NULL DEFAULT 1,
  auto_turn_count INTEGER NOT NULL DEFAULT 0,
  pause_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS hub_mission_milestones (
  id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES hub_missions(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  target_kind TEXT NOT NULL DEFAULT 'space',
  space_id TEXT,
  familiar_id TEXT,
  child_chat_id TEXT,
  worktree_path TEXT,
  branch_name TEXT,
  card_id TEXT,
  settlement_status TEXT,
  summary TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_hub_missions_conversation_id
  ON hub_missions(conversation_id);

CREATE INDEX IF NOT EXISTS idx_hub_mission_milestones_mission_id
  ON hub_mission_milestones(mission_id);

CREATE INDEX IF NOT EXISTS idx_hub_mission_milestones_child_chat_id
  ON hub_mission_milestones(child_chat_id);

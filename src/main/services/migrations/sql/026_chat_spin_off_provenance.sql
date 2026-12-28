-- Spin-off provenance (WS65-1/WS65-3). `handoff_from_id` is the self-referencing
-- parent link that WS62's "Continue in fresh chat" handoff also reuses.
ALTER TABLE conversations ADD COLUMN handoff_from_id TEXT REFERENCES conversations(id) ON DELETE SET NULL;
ALTER TABLE conversations ADD COLUMN spin_off_source TEXT;

CREATE INDEX IF NOT EXISTS idx_conversations_handoff_from_id ON conversations(handoff_from_id);

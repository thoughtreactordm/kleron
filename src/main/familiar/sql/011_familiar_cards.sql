-- Summary feed cards (WS31-28, spec-familiar-summary §5). One row per card;
-- `updates` is a JSON FamiliarCardUpdate[], newest last, and `proposal` a JSON
-- FamiliarProposal on a proposal card. A run has one living card (S5).
CREATE TABLE IF NOT EXISTS familiar_cards (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  run_id TEXT,
  mandate_id TEXT,
  approval_id TEXT,
  proposal TEXT,
  updates TEXT NOT NULL DEFAULT '[]',
  read_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_familiar_cards_run ON familiar_cards (run_id)
  WHERE kind = 'run';
CREATE INDEX IF NOT EXISTS idx_familiar_cards_updated ON familiar_cards (updated_at);

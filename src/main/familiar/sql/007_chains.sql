-- Chains (WS31-39, spec-familiar-chains §4.1, §5): Familiar owning a
-- workstream, and the episodes (chains) it works the workstream's cards in.

-- The mandate's checks (JSON string[]) and the card labels it leaves to a human
-- (JSON string[], NULL for none besides `verification`).
ALTER TABLE mandates ADD COLUMN checks TEXT NOT NULL DEFAULT '[]';
ALTER TABLE mandates ADD COLUMN human_labels TEXT;

-- One project holds a workstream under one active ownership at a time.
CREATE TABLE IF NOT EXISTS ownerships (
  id TEXT PRIMARY KEY,
  mandate_id TEXT NOT NULL REFERENCES mandates (id) ON DELETE CASCADE,
  project_root TEXT NOT NULL,
  workstream TEXT NOT NULL,
  filter TEXT,
  run_window TEXT NOT NULL DEFAULT 'any',
  cap_usd REAL,
  status TEXT NOT NULL CHECK (status IN ('active', 'released')),
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ownerships_mandate ON ownerships (mandate_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ownerships_active
  ON ownerships (project_root, workstream) WHERE status = 'active';

-- One row per episode. Steps are a JSON ChainStep[]: a chain runs one step at a
-- time, and the rows are only ever read whole.
CREATE TABLE IF NOT EXISTS chains (
  id TEXT PRIMARY KEY,
  ownership_id TEXT NOT NULL REFERENCES ownerships (id) ON DELETE CASCADE,
  base TEXT NOT NULL,
  phase_branch TEXT NOT NULL,
  baseline TEXT,
  status TEXT NOT NULL CHECK (
    status IN ('running', 'waiting', 'parked', 'landing', 'landed', 'stopped')
  ),
  wait_reason TEXT,
  steps TEXT NOT NULL DEFAULT '[]',
  coordinator_turns INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  landed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_chains_ownership ON chains (ownership_id, created_at);
CREATE INDEX IF NOT EXISTS idx_chains_status ON chains (status);

-- A chain run's notes name the chain and card. A handoff note reaches only that
-- chain's later steps; every other note reaches the mandate's runs as before.
ALTER TABLE notes ADD COLUMN chain_id TEXT REFERENCES chains (id) ON DELETE CASCADE;
ALTER TABLE notes ADD COLUMN task_id TEXT;
ALTER TABLE notes ADD COLUMN handoff INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_notes_chain ON notes (chain_id) WHERE chain_id IS NOT NULL;

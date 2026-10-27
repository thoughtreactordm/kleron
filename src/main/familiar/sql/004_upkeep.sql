-- Upkeep (WS31-20, spec-familiar §12 P2). A `schedule` run names the upkeep
-- job it ran (`RunJob` JSON): its job id, template id and title, and whether
-- it was a catch-up.
ALTER TABLE runs ADD COLUMN job TEXT;

-- One row per finding an upkeep template has reported for a mandate, keyed by
-- the template's stable finding key, so the same finding files one triage
-- card across runs. A finding a later run no longer reports is resolved; its
-- card is left alone. One that comes back is unresolved.
CREATE TABLE IF NOT EXISTS upkeep_findings (
  mandate_id TEXT NOT NULL REFERENCES mandates (id) ON DELETE CASCADE,
  template_id TEXT NOT NULL,
  key TEXT NOT NULL,
  severity TEXT NOT NULL,
  title TEXT NOT NULL,
  card_task_id TEXT,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  resolved_at INTEGER,
  PRIMARY KEY (mandate_id, template_id, key)
);

CREATE INDEX IF NOT EXISTS idx_upkeep_findings_seen ON upkeep_findings (first_seen);
CREATE INDEX IF NOT EXISTS idx_upkeep_findings_resolved ON upkeep_findings (resolved_at);

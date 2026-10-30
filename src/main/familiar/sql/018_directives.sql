-- Project access and directives (WS31-52, spec-familiar-sidekick SK5, SK6,
-- §4.3, §5). A `mandates` row is now a project access: the ceiling. Its
-- `body` and `schedule` columns are legacy; the directives below hold them.
-- JSON columns hold the shapes in shared/familiar/types.ts.

CREATE TABLE IF NOT EXISTS directives (
  id TEXT PRIMARY KEY,
  access_id TEXT NOT NULL REFERENCES mandates (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('live', 'draft', 'paused')),
  is_default INTEGER NOT NULL DEFAULT 0,
  match TEXT,
  agent TEXT,
  routing_profile TEXT,
  policy_overrides TEXT,
  budget TEXT,
  schedule TEXT,
  approved_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_directives_access ON directives (access_id, created_at);
-- One default directive per access.
CREATE UNIQUE INDEX IF NOT EXISTS idx_directives_default ON directives (access_id) WHERE is_default = 1;

-- Each mandate becomes its access plus one live default directive with its
-- name, brief and schedule; the personal one's is the seeded Sidekick. The id
-- is the access's with a `dir_` prefix, so runs and ownerships backfill to it.
INSERT INTO directives (
  id, access_id, name, body, status, is_default, schedule, approved_at, created_at, updated_at
)
SELECT
  'dir_' || id, id, CASE WHEN kind = 'personal' THEN 'Sidekick' ELSE name END, body, 'live', 1,
  schedule, approved_at, created_at, updated_at
FROM mandates;

ALTER TABLE runs ADD COLUMN directive_id TEXT;
UPDATE runs SET directive_id = 'dir_' || mandate_id;
CREATE INDEX IF NOT EXISTS idx_runs_directive ON runs (directive_id, created_at);

ALTER TABLE ownerships ADD COLUMN directive_id TEXT;
UPDATE ownerships SET directive_id = 'dir_' || mandate_id;

-- A directive's sub-budget is charged to `ledger` under its id, as the host
-- keys are; drop its rows with it.
CREATE TRIGGER IF NOT EXISTS ledger_directive_deleted
AFTER DELETE ON directives
BEGIN
  DELETE FROM ledger WHERE mandate_id = OLD.id;
END;

-- Rename the mandate model to project access and directives all the way
-- through (WS31-63, spec-familiar §3, §7). Rows migrate in place: `mandates`
-- becomes `project_access`, and every `mandate_id` becomes `access_id`.
-- SQLite rewrites the foreign keys and trigger bodies that name them; the
-- indexes and the ledger cascade trigger are recreated under the new names.

ALTER TABLE mandates RENAME TO project_access;

ALTER TABLE goals RENAME COLUMN mandate_id TO access_id;
ALTER TABLE runs RENAME COLUMN mandate_id TO access_id;
ALTER TABLE notes RENAME COLUMN mandate_id TO access_id;
ALTER TABLE ledger RENAME COLUMN mandate_id TO access_id;
ALTER TABLE upkeep_findings RENAME COLUMN mandate_id TO access_id;
ALTER TABLE ownerships RENAME COLUMN mandate_id TO access_id;
ALTER TABLE familiar_cards RENAME COLUMN mandate_id TO access_id;

DROP INDEX IF EXISTS idx_mandates_personal;
CREATE UNIQUE INDEX IF NOT EXISTS idx_project_access_personal ON project_access (kind)
  WHERE kind = 'personal';
DROP INDEX IF EXISTS idx_goals_mandate;
CREATE INDEX IF NOT EXISTS idx_goals_access ON goals (access_id);
DROP INDEX IF EXISTS idx_runs_mandate;
CREATE INDEX IF NOT EXISTS idx_runs_access ON runs (access_id, created_at);
DROP INDEX IF EXISTS idx_notes_mandate;
CREATE INDEX IF NOT EXISTS idx_notes_access ON notes (access_id, created_at);
DROP INDEX IF EXISTS idx_ownerships_mandate;
CREATE INDEX IF NOT EXISTS idx_ownerships_access ON ownerships (access_id, created_at);

-- The ledger keeps its rows for host keys, so its cascade stays a trigger.
DROP TRIGGER IF EXISTS ledger_mandate_deleted;
CREATE TRIGGER IF NOT EXISTS ledger_access_deleted
AFTER DELETE ON project_access
BEGIN
  DELETE FROM ledger WHERE access_id = OLD.id;
END;

DROP TRIGGER IF EXISTS ledger_directive_deleted;
CREATE TRIGGER IF NOT EXISTS ledger_directive_deleted
AFTER DELETE ON directives
BEGIN
  DELETE FROM ledger WHERE access_id = OLD.id;
END;

-- JSON written under the old names: a Tell Familiar… scope in a supervisor
-- run's recovery, a brief's sources, and a proposal's target.
UPDATE runs SET recovery = REPLACE(recovery, '"mandateId":', '"accessId":')
  WHERE recovery LIKE '%"mandateId":%';
UPDATE briefs SET sources = REPLACE(sources, '"kind":"mandate"', '"kind":"access"')
  WHERE sources LIKE '%"kind":"mandate"%';
UPDATE familiar_cards SET proposal = REPLACE(proposal, '"kind":"mandate"', '"kind":"directive"')
  WHERE proposal LIKE '%"kind":"mandate"%';

-- Upkeep jobs' scheduler sources, `mandate:<id>:job:<jobId>`, become
-- `access:<id>:job:<jobId>`, and so do the catch-up cards that name them.
UPDATE schedule_state SET source_id = 'access:' || substr(source_id, 9)
  WHERE source_id LIKE 'mandate:%';
UPDATE familiar_cards SET id = 'catch-up:access:' || substr(id, 18)
  WHERE id LIKE 'catch-up:mandate:%';

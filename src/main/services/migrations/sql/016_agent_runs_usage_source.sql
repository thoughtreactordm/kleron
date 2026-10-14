-- Who reported a run's usage, and Kiro's metered credits (WS9-26). The source
-- decides how its tokens are priced (Codex counts cached input inside input
-- tokens). Credits stay in their own unit and are never converted to dollars.
-- Nullable: null means not reported, or the run predates this migration.

ALTER TABLE agent_runs ADD COLUMN usage_source TEXT;
ALTER TABLE agent_runs ADD COLUMN credits_used REAL;
ALTER TABLE agent_runs ADD COLUMN credit_unit TEXT;

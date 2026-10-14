-- Session-wide token counts per run, from `agent:usage`. Nullable: null means
-- the brand didn't report tokens (Kiro reports credits) or the run predates
-- this migration, so the panel shows "—" rather than zero.

ALTER TABLE agent_runs ADD COLUMN input_tokens INTEGER;
ALTER TABLE agent_runs ADD COLUMN output_tokens INTEGER;
ALTER TABLE agent_runs ADD COLUMN cache_read_tokens INTEGER;
ALTER TABLE agent_runs ADD COLUMN cache_create_tokens INTEGER;

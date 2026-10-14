-- Tool and time activity per run (WS9-27): tool calls and errors, busy time
-- (turn time, waits excluded) and time spent waiting on the user. Nullable:
-- null means the run predates this migration, or (waiting) the brand has no
-- approval path, so the panel shows "—" rather than zero.

ALTER TABLE agent_runs ADD COLUMN tool_calls INTEGER;
ALTER TABLE agent_runs ADD COLUMN tool_errors INTEGER;
ALTER TABLE agent_runs ADD COLUMN busy_ms INTEGER;
ALTER TABLE agent_runs ADD COLUMN waiting_ms INTEGER;

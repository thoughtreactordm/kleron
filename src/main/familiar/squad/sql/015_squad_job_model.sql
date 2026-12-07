-- Resolved runnable agent id and routing reason for Squad jobs (WS52-4, SH5).
-- Note: `effort` column was already added in 014_squad_job_agent_effort.sql.
ALTER TABLE squad_jobs ADD COLUMN agent_id TEXT;
ALTER TABLE squad_jobs ADD COLUMN route_reason TEXT;

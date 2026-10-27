-- The agent a mandate's runs dispatch to (WS31-26, spec-familiar D9): a JSON
-- `{ id, effort? }`, `id` as `<brand>:<model>`. NULL keeps the Claude default.
-- A job's override lives in the schedule JSON, on the job.
ALTER TABLE mandates ADD COLUMN agent TEXT;

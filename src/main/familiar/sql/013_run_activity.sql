-- Timeline activity (spec-familiar-summary S3, §4.2). The agent's tool calls
-- and text excerpts are `activity` rows, capped per run on their own so gate
-- and state events are never dropped. A tool call's row takes its result
-- later, in place: `rev` is the seq of a row's last write, from the same
-- counter as `seq`, so an incremental read (`rev > afterSeq`) sees the update.
ALTER TABLE run_events ADD COLUMN activity INTEGER NOT NULL DEFAULT 0;
ALTER TABLE run_events ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
UPDATE run_events SET rev = seq;
CREATE INDEX IF NOT EXISTS idx_run_events_rev ON run_events (run_id, rev);

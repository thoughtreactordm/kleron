-- What a Familiar hands back to you (spec-familiar-squad §6.2, R14, §10 `SquadAsk`).
-- Allow once on a spend ask lets that one job spend past the allowance (U18).
ALTER TABLE squad_jobs ADD COLUMN spend_allowed INTEGER NOT NULL DEFAULT 0;

CREATE TABLE squad_asks (
  id TEXT PRIMARY KEY,
  job_id TEXT,                    -- null for the app's own asks (routing, a new domain)
  familiar TEXT,
  kind TEXT NOT NULL,
  ask TEXT NOT NULL,              -- JSON: SquadAsk
  raised_by TEXT NOT NULL,        -- 'job' | 'host'
  state TEXT NOT NULL,            -- 'open' | 'done' | 'dismissed'
  error TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE INDEX squad_asks_state ON squad_asks (state, created_at);
CREATE INDEX squad_asks_job ON squad_asks (job_id, kind);

-- WS48-5: the squad sweeps list every job and ask oldest first, and the
-- allowance sums paid spend since a date. Each was a full scan plus a sort.
CREATE INDEX squad_jobs_created ON squad_jobs (created_at, id);
CREATE INDEX squad_jobs_paid ON squad_jobs (paid, created_at);
CREATE INDEX squad_asks_created ON squad_asks (created_at, id);

-- Dedicated check-failure retry state and GitHub Actions CI SHA deduplication (WS52-6, SH10, SH11).
ALTER TABLE squad_jobs ADD COLUMN verify_tries INTEGER NOT NULL DEFAULT 0;
ALTER TABLE squad_jobs ADD COLUMN verify_failure TEXT;
ALTER TABLE squad_jobs ADD COLUMN last_ci_failed_sha TEXT;

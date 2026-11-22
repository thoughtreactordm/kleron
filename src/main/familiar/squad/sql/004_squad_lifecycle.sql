-- A card job's lifecycle (spec-familiar-squad §3, R27, U17): the hint you give a
-- stuck job when you retry it, and where its PR stands on GitHub.
ALTER TABLE squad_jobs ADD COLUMN hint TEXT;
ALTER TABLE squad_jobs ADD COLUMN pr_state TEXT;    -- 'open' | 'merged' | 'closed'

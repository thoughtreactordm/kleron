-- Card/explicit agent & effort overrides carried on Squad jobs (WS52-3, SH5/SH6/SH7).
ALTER TABLE squad_jobs ADD COLUMN agent TEXT;
ALTER TABLE squad_jobs ADD COLUMN effort TEXT;

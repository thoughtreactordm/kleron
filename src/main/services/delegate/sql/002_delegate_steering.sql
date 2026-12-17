-- Steering engine (Wave 1): the resolved job kind and the A5 first-pass
-- verdict per job. Additive only; pre-existing rows read back as NULL.

ALTER TABLE delegate_routes ADD COLUMN job_kind TEXT;
ALTER TABLE delegate_routes ADD COLUMN first_pass INTEGER;

-- The job kind the steering plan settled on, and the first-pass verdict.
-- Additive only; pre-existing rows read back as NULL.

ALTER TABLE delegate_routes ADD COLUMN job_kind TEXT;
ALTER TABLE delegate_routes ADD COLUMN first_pass INTEGER;

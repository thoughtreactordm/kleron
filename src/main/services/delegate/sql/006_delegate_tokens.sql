-- What each job used, for the per-model medians. Additive; old rows stay NULL.

ALTER TABLE delegate_routes ADD COLUMN input_tokens INTEGER;
ALTER TABLE delegate_routes ADD COLUMN output_tokens INTEGER;
ALTER TABLE delegate_routes ADD COLUMN length_capped INTEGER;

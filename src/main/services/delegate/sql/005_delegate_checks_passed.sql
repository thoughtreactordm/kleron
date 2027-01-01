-- Whether the project checks passed, apart from `first_pass`, which also
-- needs a clean finish in under eight calls. Additive; old rows stay NULL.

ALTER TABLE delegate_routes ADD COLUMN checks_passed INTEGER;

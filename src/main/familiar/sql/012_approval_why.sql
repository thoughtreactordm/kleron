-- Explained approvals (WS31-30, spec-familiar-summary S6, §4.4): the agent's
-- why and impact from `kleron_familiar_request`. A gate-raised approval starts
-- without them and picks up the why from the request that follows it.
ALTER TABLE approvals ADD COLUMN why TEXT;
ALTER TABLE approvals ADD COLUMN impact TEXT;

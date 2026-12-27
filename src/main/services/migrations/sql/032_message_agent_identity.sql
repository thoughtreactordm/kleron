-- Persist brand and model alongside agentLabel so mid-chat handoff attribution
-- and cross-brand watermarks survive app restarts.
ALTER TABLE messages ADD COLUMN agent_brand TEXT;
ALTER TABLE messages ADD COLUMN agent_model TEXT;

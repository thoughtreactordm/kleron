-- WS35-24: a chat a Hub chat dispatched into its space (spec-hub H35) records
-- where it came from, as JSON ({"kind":"hub","conversationId":"…"}), so its
-- result finds its way back to the Hub thread. NULL for every other chat.
ALTER TABLE conversations ADD COLUMN origin TEXT;

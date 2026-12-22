-- Where the chat's agent last ran and why, as JSON (src/shared/chatPlacement.ts).
-- Written at each session start, so a restart carries on in the same folder.
-- NULL on a chat that has not started a session since this column was added.
ALTER TABLE conversations ADD COLUMN placement TEXT;
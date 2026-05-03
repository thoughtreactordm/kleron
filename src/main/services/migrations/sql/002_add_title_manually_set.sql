-- Add titleManuallySet column to track user-renamed conversations
ALTER TABLE conversations ADD COLUMN titleManuallySet INTEGER NOT NULL DEFAULT 0;

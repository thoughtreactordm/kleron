-- Per-conversation composer agent + effort. FAFO is session-only and is not stored.
ALTER TABLE conversations ADD COLUMN composerSelection TEXT;

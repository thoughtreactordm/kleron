-- WS19-14: each conversation pins a working directory at creation (defaulting to
-- the active repo at that moment). Persisted so the pin survives a reload and a
-- Picker switch never redirects the conversation. NULL for pre-existing rows —
-- callers fall back to the active repo / PM root when reading a null cwd.
ALTER TABLE conversations ADD COLUMN cwd TEXT;

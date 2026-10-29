-- Host fallback summaries (WS31-36, spec-familiar-summary S6, §4.4): an
-- approval's why written by the host's summary model when the agent gave none.
-- An agent's own why replaces it and clears the mark.
ALTER TABLE approvals ADD COLUMN why_by_host INTEGER NOT NULL DEFAULT 0;

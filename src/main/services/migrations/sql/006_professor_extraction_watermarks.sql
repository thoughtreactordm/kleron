-- Professor automatic lesson extraction (WS5-6 / AX1).
-- Tracks how far the extraction pass has consumed each conversation, so a run
-- only feeds NEW messages to the model and never re-extracts the same turns.
-- Keyed by conversation and stored alongside the transcript it watermarks (this
-- per-project chat DB). No FK to conversations: a stale watermark row is
-- harmless, and the extractor tolerates a missing/behind conversation.

CREATE TABLE professor_extraction_watermarks (
  conversation_id TEXT    PRIMARY KEY,
  last_sort_order INTEGER NOT NULL,   -- highest message sortOrder already extracted
  updated_at      INTEGER NOT NULL    -- epoch ms
);

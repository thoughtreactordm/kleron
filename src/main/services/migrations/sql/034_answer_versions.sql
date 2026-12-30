-- Answers that a retry replaced, one row each with its messages as JSON. The answer on screen stays
-- in `messages`, so nothing that reads a chat sees the others. `position` counts from 1; the number
-- that is missing belongs to the answer on screen.
CREATE TABLE answer_versions (
  id              INTEGER PRIMARY KEY,
  conversation_id TEXT    NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  question_id     TEXT    NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  position        INTEGER NOT NULL,
  messages        TEXT    NOT NULL,
  session_ids     TEXT    NOT NULL,
  placement       TEXT,
  changed_files   TEXT    NOT NULL DEFAULT '[]'
);

CREATE INDEX idx_answer_versions_question ON answer_versions(question_id, position);
CREATE INDEX idx_answer_versions_conversation ON answer_versions(conversation_id);

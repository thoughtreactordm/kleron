-- Cards one Familiar's job filed into Agent To Do for another domain
-- (spec-familiar-squad R32–R34, §10 `CardHandoff`): the card's provenance, the
-- filing job's checkpoint for the receiving brief, and the depth (R33).
CREATE TABLE squad_handoffs (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  familiar TEXT NOT NULL,
  from_job_id TEXT NOT NULL,
  from_card_id TEXT,
  from_label TEXT NOT NULL,
  chat_id TEXT,
  summary TEXT,
  depth INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX squad_handoffs_card ON squad_handoffs (space_id, card_id, created_at);

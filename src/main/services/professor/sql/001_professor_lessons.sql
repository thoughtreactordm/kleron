-- Professor learning store (WS5-1 / Professor P1).
-- A single global DB (userData/professor/professor.db). `projectId` scopes a
-- lesson to a project (concept/skill/project-knowledge); NULL = global
-- (corrections/goals that apply across projects). SRS columns are present for
-- P2 (spaced-repetition reviews) but unused in P1.

CREATE TABLE lessons (
  id             TEXT    PRIMARY KEY,                       -- ULID
  projectId      TEXT,                                      -- NULL = global; else project-path hash
  type           TEXT    NOT NULL,                          -- concept | skill | correction | goal
  title          TEXT    NOT NULL,
  content        TEXT    NOT NULL DEFAULT '',
  source         TEXT,                                      -- e.g. agent brand / conversationId / 'user'
  priority       TEXT    NOT NULL DEFAULT 'medium',         -- low | medium | high
  tags           TEXT,                                      -- JSON array of strings
  srsEasiness    REAL    NOT NULL DEFAULT 2.5,              -- SRS metadata (unused in P1)
  srsInterval    INTEGER NOT NULL DEFAULT 0,
  srsNextReview  INTEGER,                                   -- epoch ms, nullable
  approvalStatus TEXT    NOT NULL DEFAULT 'pending',        -- pending | approved
  createdAt      INTEGER NOT NULL,                          -- epoch ms
  updatedAt      INTEGER NOT NULL                           -- epoch ms
);

CREATE INDEX idx_lessons_project ON lessons(projectId);
CREATE INDEX idx_lessons_type ON lessons(type);
CREATE INDEX idx_lessons_status ON lessons(approvalStatus);
CREATE INDEX idx_lessons_nextreview ON lessons(srsNextReview);

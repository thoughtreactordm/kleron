-- Hybrid Familiar Library (spec-familiar-polish-2 §6.1, FP4): tracks both
-- space-managed wikis/artifacts (.kleron/wiki, .kleron/artifacts) and personal
-- cross-space items (<userData>/squad/library/<familiarId>/{wiki,artifacts}).
-- Uses an expression UNIQUE index because SQLite treats NULL space_id values as
-- distinct in table-level UNIQUE constraints.

CREATE TABLE IF NOT EXISTS familiar_library_items (
  id TEXT PRIMARY KEY,
  familiar_id TEXT NOT NULL,
  scope TEXT NOT NULL,             -- 'space' | 'personal'
  space_id TEXT,                   -- non-null when scope = 'space'
  kind TEXT NOT NULL,              -- 'wiki' | 'artifact'
  ref_key TEXT NOT NULL,           -- wiki slug (space/personal) or artifact id
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_familiar_library_unique
  ON familiar_library_items(familiar_id, scope, IFNULL(space_id, ''), kind, ref_key);

CREATE INDEX IF NOT EXISTS idx_familiar_library_fam
  ON familiar_library_items(familiar_id, updated_at DESC);

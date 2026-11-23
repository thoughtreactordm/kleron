-- How each Agent To Do card was routed (spec-familiar-squad §3, R9, R10, §10
-- `CardRoute`). Rows are kept after they close: your answers feed routing memory
-- once P2 lands.
CREATE TABLE squad_routes (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  title TEXT NOT NULL,
  state TEXT NOT NULL,            -- CardRouteState
  familiar TEXT,
  by TEXT,                        -- 'jev' | 'you' | 'sole'
  confidence REAL,
  reason TEXT,
  options TEXT,                   -- JSON: [FamiliarId, FamiliarId]
  ask_id TEXT,
  job_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX squad_routes_card ON squad_routes (space_id, card_id, created_at);
CREATE INDEX squad_routes_state ON squad_routes (state);

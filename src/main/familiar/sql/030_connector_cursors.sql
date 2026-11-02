-- Chat connector catch-up floors (WS32-3, spec-familiar-connectors §3.4): the
-- newest message seen per channel or thread, so messages typed while Kleron
-- was off still arrive when it reconnects.
CREATE TABLE IF NOT EXISTS connector_cursors (
  provider TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  last_seen_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (provider, channel_id)
);

-- The chat app on squad.db (spec-familiar-squad §8, WS37-21). The pairing,
-- thread map and catch-up floors keep familiar 029/030's shape, so one set of
-- queries (`connectors/connectorTables.ts`) serves both stores.

CREATE TABLE IF NOT EXISTS connector_binding (
  provider TEXT PRIMARY KEY,
  guild_id TEXT,
  channel_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  paired_at INTEGER NOT NULL
);

-- `kind = 'ask'` rows are squad asks posted with buttons (U31). `settled_at`
-- is set once the message says who answered it, so a restart edits each once.
CREATE TABLE IF NOT EXISTS connector_refs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  kind TEXT NOT NULL,
  item_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  thread_id TEXT,
  created_at INTEGER NOT NULL,
  settled_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_connector_refs_item ON connector_refs (provider, kind, item_id);
CREATE INDEX IF NOT EXISTS idx_connector_refs_thread ON connector_refs (provider, thread_id);
CREATE INDEX IF NOT EXISTS idx_connector_refs_message ON connector_refs (provider, message_id);

CREATE TABLE IF NOT EXISTS connector_cursors (
  provider TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  last_seen_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (provider, channel_id)
);

-- Each Familiar's webhook in the paired channel (U30): it posts under the
-- Familiar's name and avatar. The token is the webhook's own, scoped to that
-- channel; a new pairing or bot token makes new ones.
CREATE TABLE IF NOT EXISTS connector_webhooks (
  provider TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  familiar TEXT NOT NULL,
  webhook_id TEXT NOT NULL,
  token TEXT NOT NULL,
  avatar_key TEXT,
  avatar_url TEXT,
  PRIMARY KEY (provider, channel_id, familiar)
);

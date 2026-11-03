-- Chat connectors (WS32-2, spec-familiar-connectors §3.2, C8, C11).
--
-- connector_binding: the pairing, one per provider. Inbound events from any
-- other user or channel are dropped (C8). `guild_id` is Discord's server; a
-- Telegram chat has none.
--
-- connector_refs: the thread map. Each message the hub sends for an approval,
-- a request or the brief, so a reply in a two-day-old thread, or a button on
-- an old message, still finds its row after a restart.
--
-- The chat app is its own global switch (`familiar.connector.enabled`, off by
-- default), so every access goes to it unless you take `connector` out of its
-- channels in the access form, as 028 did for push.

CREATE TABLE IF NOT EXISTS connector_binding (
  provider TEXT PRIMARY KEY,
  guild_id TEXT,
  channel_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  paired_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS connector_refs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  kind TEXT NOT NULL,
  item_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  thread_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_connector_refs_item ON connector_refs (provider, kind, item_id);
CREATE INDEX IF NOT EXISTS idx_connector_refs_thread ON connector_refs (provider, thread_id);
CREATE INDEX IF NOT EXISTS idx_connector_refs_message ON connector_refs (provider, message_id);

UPDATE project_access
SET channels = json_insert(channels, '$[#]', 'connector')
WHERE NOT EXISTS (SELECT 1 FROM json_each(project_access.channels) WHERE value = 'connector');

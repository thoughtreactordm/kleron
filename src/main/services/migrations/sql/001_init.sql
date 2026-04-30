-- M3 initial schema: conversations, messages, message_parts

CREATE TABLE conversations (
  id        TEXT    PRIMARY KEY,
  title     TEXT    NOT NULL,
  pinned    INTEGER NOT NULL DEFAULT 0,
  agentIcon TEXT    NOT NULL DEFAULT '',
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  sessionIds TEXT   -- JSON: { agentBrand: resumeSessionId }
);

CREATE TABLE messages (
  id              TEXT    PRIMARY KEY,
  conversationId  TEXT    NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role            TEXT    NOT NULL CHECK (role IN ('user', 'agent', 'system')),
  content         TEXT    NOT NULL DEFAULT '',
  displayContent  TEXT,
  timestamp       TEXT    NOT NULL,
  terminalId      TEXT,
  agentLabel      TEXT,
  agentIcon       TEXT,
  gagGif          TEXT,   -- JSON blob
  sortOrder       INTEGER NOT NULL
);

CREATE INDEX idx_messages_conversation ON messages(conversationId, sortOrder);

CREATE TABLE message_parts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  messageId  TEXT    NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  partIndex  INTEGER NOT NULL,
  type       TEXT    NOT NULL,
  data       TEXT    NOT NULL  -- JSON: type-specific fields
);

CREATE INDEX idx_message_parts_message ON message_parts(messageId, partIndex);

-- Full-text search over message content
CREATE VIRTUAL TABLE messages_fts USING fts5(
  content,
  content=messages,
  content_rowid=rowid
);

-- Keep FTS index in sync with inserts/deletes
CREATE TRIGGER messages_fts_insert AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
END;

CREATE TRIGGER messages_fts_delete AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
END;

CREATE TRIGGER messages_fts_update AFTER UPDATE OF content ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
  INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
END;

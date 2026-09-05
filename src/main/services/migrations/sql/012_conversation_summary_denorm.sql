-- WS20-4: denormalize sidebar summary fields onto conversations so
-- getConversationSummaries is a flat scan instead of a per-conversation
-- correlated subquery + COUNT aggregate over messages.
--
-- Backfill reproduces the old query exactly: messageCount was
-- COUNT(m.id) over a LEFT JOIN (0 when no messages), lastMessagePreview was
-- the raw `content` of the highest-sortOrder message (NULL when none).
-- Maintained transactionally by createMessage / deleteMessage from here on.
ALTER TABLE conversations ADD COLUMN lastMessagePreview TEXT;
ALTER TABLE conversations ADD COLUMN messageCount INTEGER NOT NULL DEFAULT 0;

UPDATE conversations SET
  messageCount = (
    SELECT COUNT(*) FROM messages WHERE conversationId = conversations.id
  ),
  lastMessagePreview = (
    SELECT content FROM messages
    WHERE conversationId = conversations.id
    ORDER BY sortOrder DESC LIMIT 1
  );

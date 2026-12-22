-- Two rows of a chat could be saved with the same sortOrder, which left their order after a
-- reload to chance. Number those chats again from 0, keeping saved order for the ties.
UPDATE messages SET sortOrder = ranked.n
FROM (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY conversationId ORDER BY sortOrder, rowid) - 1 AS n
  FROM messages
  WHERE conversationId IN (
    SELECT conversationId FROM messages GROUP BY conversationId, sortOrder HAVING COUNT(*) > 1
  )
) AS ranked
WHERE messages.id = ranked.id;
-- Two rows of a chat could be saved with the same sortOrder, which left their order after a
-- reload to chance. Number those chats again from 0, in the order the rows were added.
--
-- rowid is the order the rows were added in, but it can't replace sortOrder: a reply is saved
-- after a divider that sits below it. So a chat is read as runs of rows. A row starts a new run
-- when its place was already taken in the current one, or when it is a prompt (always added at the
-- end) placed above an earlier row: both happen to rows saved after others were deleted. Each run
-- follows the one before it and keeps its own order.
CREATE TEMP TABLE tied_rows (
  n INTEGER PRIMARY KEY,
  messageRow INTEGER NOT NULL,
  conversationId TEXT NOT NULL,
  role TEXT NOT NULL,
  sortOrder INTEGER NOT NULL
);
INSERT INTO tied_rows (messageRow, conversationId, role, sortOrder)
SELECT rowid, conversationId, role, sortOrder FROM messages
WHERE conversationId IN (
  SELECT conversationId FROM messages GROUP BY conversationId, sortOrder HAVING COUNT(*) > 1
)
ORDER BY conversationId, rowid;

-- One step per row, so a long chat doesn't hold up opening the database. `start` and `highest`
-- are the first rowid and the highest place of the run before this row; `fresh` starts a new one.
WITH RECURSIVE
  walk(n, messageRow, conversationId, sortOrder, start, highest, fresh) AS (
    SELECT n, messageRow, conversationId, sortOrder, messageRow, sortOrder, 1
    FROM tied_rows WHERE n = 1
    UNION ALL
    SELECT t.n, t.messageRow, t.conversationId, t.sortOrder,
      iif(w.fresh, w.messageRow, w.start),
      iif(w.fresh, w.sortOrder, max(w.highest, w.sortOrder)),
      t.conversationId <> w.conversationId
        OR (t.role = 'user' AND t.sortOrder <= iif(w.fresh, w.sortOrder, max(w.highest, w.sortOrder)))
        OR EXISTS (
          SELECT 1 FROM messages p
          WHERE p.conversationId = t.conversationId AND p.sortOrder = t.sortOrder
            AND p.rowid >= iif(w.fresh, w.messageRow, w.start) AND p.rowid < t.messageRow
        )
    FROM walk w JOIN tied_rows t ON t.n = w.n + 1
  ),
  ranked AS (
    SELECT messageRow,
      ROW_NUMBER() OVER (
        PARTITION BY conversationId ORDER BY iif(fresh, messageRow, start), sortOrder
      ) - 1 AS place
    FROM walk
  )
UPDATE messages SET sortOrder = ranked.place
FROM ranked WHERE messages.rowid = ranked.messageRow;

-- The last message may be a different one now. Stop markers never preview.
UPDATE conversations SET lastMessagePreview = (
  SELECT content FROM messages
  WHERE conversationId = conversations.id AND content NOT LIKE 'kleron:stop-marker:%'
  ORDER BY sortOrder DESC LIMIT 1
)
WHERE id IN (SELECT conversationId FROM tied_rows);

DROP TABLE tied_rows;

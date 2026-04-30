# Create ChatDatabase service with schema and CRUD operations

**Branch:** `m3/p1-chat-database`
**Card:** https://app.notion.com/p/352735a359b2815e8f53e1735b725a9f
**Phase:** P1: SQLite Persistence

## Summary

Adds full CRUD operations and shared TypeScript types to the ChatDatabase service, completing the persistence layer for conversations and messages.

- **Conversations CRUD** — `createConversation`, `getConversation`, `getAllConversations` (pinned-first, then by updatedAt), `updateConversation` (partial updates for title, pinned, agentIcon, sessionIds), `deleteConversation` with cascade to messages and parts.
- **Messages CRUD** — `createMessage` inserts a message and its parts atomically in a transaction, `getMessagesByConversation` joins parts back onto messages via a Map-based grouping strategy, `deleteMessage` removes message and cascading parts.
- **Full-text search** — `searchMessages` queries the FTS5 virtual table with snippet extraction and returns matched messages with conversation context.
- **Shared types** — New `src/shared/chatDb.ts` exports `Conversation`, `PersistedChatMessage`, `MessagePart`, and input types (`CreateConversationInput`, `CreateMessageInput`, etc.) for use across main/renderer via IPC.

## Files Changed

- `src/main/services/ChatDatabase.ts` — Added conversation CRUD (create, get, getAll, update, delete), message CRUD (create, getByConversation, delete), and full-text search methods
- `src/shared/chatDb.ts` — New shared type definitions for conversations, messages, message parts, and CRUD input shapes

## Test Plan

- [ ] Create a conversation via `createConversation` — verify it returns a valid `Conversation` with generated ID and timestamps
- [ ] Retrieve all conversations via `getAllConversations` — verify pinned conversations sort before non-pinned, and within each group ordering is by updatedAt DESC
- [ ] Update a conversation (title, pinned, agentIcon) via `updateConversation` — verify only specified fields change and updatedAt advances
- [ ] Create a message with multiple parts via `createMessage` — verify message and all parts are persisted atomically
- [ ] Retrieve messages via `getMessagesByConversation` — verify parts are correctly joined to their parent messages in sortOrder
- [ ] Delete a conversation — verify cascading delete removes all child messages and message parts
- [ ] Search messages via `searchMessages` — verify FTS5 returns matching messages with snippets
- [ ] Confirm all queries use prepared statements (code inspection) — no raw `exec` calls for data operations
- [ ] Confirm WAL mode is active — `PRAGMA journal_mode` returns `wal`

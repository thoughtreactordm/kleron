# Add FTS5 virtual table and conversation retention/pruning logic

**Branch:** `m3/p1-fts5-pruning`
**Card:** https://app.notion.com/p/352735a359b281e5b598d1fe3daf5e55
**Phase:** P1: SQLite Persistence

## Summary

Implements full-text search with FTS5 snippets and count-based conversation pruning for the chat persistence layer.

- **FTS5 search with snippets** — `searchMessages` now JOINs `messages_fts` with `conversations` to return `ChatSearchResult[]` containing `messageId`, `conversationId`, `conversationTitle`, highlighted `snippet` (using `<mark>` tags via FTS5 `snippet()`), `timestamp`, and `role`.
- **Count-based pruning** — `pruneConversations(maxCount)` replaces the previous time-based stub. Deletes the oldest non-pinned conversations beyond the retention limit, relying on cascade deletes (conversation → messages → parts) and FTS sync triggers for cleanup.
- **Shared search result type** — Added `ChatSearchResult` interface to `src/shared/chatDb.ts` so renderer and main process share the same search contract.

## Files Changed

- `src/shared/chatDb.ts` — Added `ChatSearchResult` interface (messageId, conversationId, conversationTitle, snippet, timestamp, role)
- `src/main/services/ChatDatabase.ts` — Rewrote `searchMessages` to use FTS5 `snippet()` with `<mark>` highlighting and JOIN conversations for title; rewrote `pruneConversations` from time-based to maxCount-based, keeping N most recent unpinned
- `src/main/ipc/chatDbHandlers.ts` — Updated `chat:pruneConversations` handler param from `olderThanMs` to `maxCount`
- `src/preload/index.ts` — Updated `searchMessages` return type and `pruneConversations` param name
- `src/preload/index.d.ts` — Updated type declarations to match new signatures

## Test Plan

- [ ] Insert messages into a conversation and verify FTS5 index returns results for the inserted content
- [ ] Search returns conversation title, matching snippet with `<mark>` highlighting, and timestamp
- [ ] Create more conversations than `maxCount` and verify pruning removes the oldest non-pinned ones
- [ ] Pin a conversation and verify it survives pruning even when it's the oldest
- [ ] Delete a conversation and verify cascade removes messages, parts, and FTS entries

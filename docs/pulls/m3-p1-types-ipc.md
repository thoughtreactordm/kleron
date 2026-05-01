# Create shared TypeScript types and IPC handlers for chat persistence

**Branch:** `m3/p1-types-ipc`
**Card:** https://app.notion.com/p/352735a359b28194badad4db8959b6ef
**Phase:** P1: SQLite Persistence

## Summary

Adds the IPC plumbing layer connecting the renderer to the ChatDatabase service, including shared types, 11 IPC handlers, and preload bridge methods.

- **Shared types (`ConversationSummary`)** — Added `ConversationSummary` interface to `src/shared/chatDb.ts` for lightweight sidebar listing (id, title, pinned, agentIcon, timestamps, messageCount, lastMessagePreview).
- **ChatDatabase service extensions** — Added `getConversationSummaries()` (single query with LEFT JOIN + subquery for efficient sidebar data) and `pruneConversations()` (deletes unpinned, empty conversations older than a configurable threshold).
- **IPC handlers** — Created `chatDbHandlers.ts` with 11 handlers: `chat:createConversation`, `chat:getConversation`, `chat:listConversations`, `chat:listConversationSummaries`, `chat:updateConversation`, `chat:deleteConversation`, `chat:addMessage`, `chat:getMessages`, `chat:deleteMessage`, `chat:searchMessages`, `chat:pruneConversations`.
- **Preload bridge** — Added 11 matching bridge methods on `window.api` with full TypeScript type declarations.
- **Handler registration** — Wired `registerChatDbHandlers` into the main process IPC initialization.

## Files Changed

- `src/shared/chatDb.ts` — Added `ConversationSummary` interface
- `src/main/services/ChatDatabase.ts` — Added `getConversationSummaries()` and `pruneConversations()` methods
- `src/main/ipc/chatDbHandlers.ts` — New file with 11 IPC handlers
- `src/preload/index.ts` — Added 11 chat bridge methods
- `src/preload/index.d.ts` — Added type declarations for all chat bridge methods
- `src/main/index.ts` — Imported and registered `registerChatDbHandlers`

## Test Plan

- [ ] All shared types compile and are importable from renderer and main (`npm run typecheck` passes)
- [ ] IPC handlers respond correctly from renderer via preload bridge
- [ ] Conversations round-trip through IPC (create in renderer, read back via `chat:getConversation`)
- [ ] Messages with all part types (text, thinking, tool-use, tool-result, MCQ) round-trip correctly through `chat:addMessage` / `chat:getMessages`

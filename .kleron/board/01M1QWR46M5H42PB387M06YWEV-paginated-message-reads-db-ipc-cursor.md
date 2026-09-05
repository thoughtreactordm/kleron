---
taskId: 01M1QWR46M5H42PB387M06YWEV
title: Paginated message reads (DB + IPC cursor)
status: in-review
priority: high
labels:
  - perf
  - main-process
  - sqlite
workstream: WS20
workstreamId: WS20-2
effort: high
order: 9
created: '2026-09-05T04:20:39.763Z'
updated: '2026-09-05T04:39:03.573Z'
---
Tier 3.8 of [[spec-chat-performance]]. Bound the unbounded history read.

**Today**: `getMessagesByConversation` (`src/main/services/ChatDatabase.ts:155`) does `SELECT * … ORDER BY sortOrder ASC` for the whole conversation plus all parts — one giant IPC payload; better-sqlite3 blocks the main process while it runs.

**Scope**
- Add `{ limit, beforeSortOrder }` cursor options to `chatGetMessages` end-to-end: `ChatDatabase.ts`, `chatDbHandlers.ts`, preload bridge, `window.api` typing. Uses the existing `(conversationId, sortOrder)` index; returns newest-first page reversed to ascending, plus a `hasMore`/next-cursor signal.
- Default page size ~50 (constant; renderer consumer lands in the windowed-rendering card).
- Backwards compatible: omitting options returns full history (existing callers unchanged until the renderer card lands).

**Acceptance**
- Paged fetch of the jumbo fixture returns correct ordered slices with stable cursors; full-fetch path unchanged; lint + typecheck green.

Main-process only — parallel-safe with renderer cards.

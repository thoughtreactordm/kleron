---
taskId: 01M1QWRG1Q80VPAVZS0X2G714R
title: Denormalize conversation summaries + stop per-persist reload
status: in-review
priority: medium
labels:
  - perf
  - main-process
  - sqlite
workstream: WS20
workstreamId: WS20-4
effort: high
order: 11
created: '2026-09-05T04:20:51.894Z'
updated: '2026-09-05T04:47:09.946Z'
---
Tier 3.10 of [[spec-chat-performance]]. Two compounding costs:

1. `getConversationSummaries` (`src/main/services/ChatDatabase.ts:273`) runs a correlated per-conversation subquery for `lastMessagePreview` + `COUNT` aggregate — scales with total conversations × messages.
2. `persistMessage` calls `loadConversations()` after **every** agent message (`src/renderer/src/stores/chat.ts:1250`), re-running that aggregate once per turn.

**Scope**
- Migration: add `lastMessagePreview` + `messageCount` columns to `conversations`, backfilled once; maintained in the same transaction as `createMessage` (and delete paths).
- `getConversationSummaries` becomes a single flat SELECT.
- Replace the per-persist `loadConversations()` with an in-memory patch of the one affected summary (title/preview/count/updatedAt), or a targeted single-summary IPC if a fresh read is needed.

**Acceptance**
- Summaries query on the jumbo fixture is a flat scan (no correlated subquery); persisting a message no longer refetches all summaries; sidebar previews stay correct after new messages, deletes, and auto-titling.

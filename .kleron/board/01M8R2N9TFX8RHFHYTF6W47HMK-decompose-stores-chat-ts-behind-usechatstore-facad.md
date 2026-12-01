---
taskId: 01M8R2N9TFX8RHFHYTF6W47HMK
title: >-
  Decompose stores/chat.ts behind useChatStore facade + chatPostProcess & break
  13 store cycles (appEvents)
status: in-review
priority: high
labels:
  - hardening
  - modularity
workstream: WS47
workstreamId: WS47-6
dependsOn:
  - 01M8R2KVQ88ZEAP40XM83WES39
order: 3
created: '2026-12-01T05:53:51.436Z'
updated: '2026-12-01T19:15:30.109Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream B → B5, bullets 1–2 (placeholder `MOD-6`, decision D4).

⚠ **Don't run this concurrently with WS10-17 (Rewind) or WS10-18 (Queue bar bug).** Both touch `stores/chat.ts`.

## Scope
- **`stores/chat.ts` (4,730 LOC)**:
  - Extract the MCQ/plan/diff parsers at L4226–4730 (505 LOC) into `src/renderer/src/utils/chatPostProcess.ts`.
  - Move the internal domains into `src/renderer/src/stores/chat/*` modules: stream ingestion, permissions, FIFO queue, SQLite hydration/LRU and auto-titling. `useChatStore` stays the public facade, so callers don't change.
  - Put `isReplayingHistory`, `replayTerminalId` and `persistentStreamConvIds` behind actions.
- **13 Pinia store cycles**: add a lightweight typed event bus, `src/renderer/src/utils/appEvents.ts`, for cross-store notifications (`chat ↔ layout`, `chat ↔ contextCards`, `chat ↔ backgroundTasks`, `worktrees → chat`, `git ↔ layout`). Move the module-level mutable refs in `stores/layout.ts` (`isPanelDragging`, etc.) behind store actions.
- Empty the store-cycle allowlist in the guard from `MOD-2`.

Mind the known traps: the focused-projection leak across mounted chats, the WS20-9 windowing offset, WS20-10 markRaw/LRU eviction, and the evict sweep dropping unfocused threads.

## Done when
0 value cycles in `stores/`, no file is over 1,500 LOC, and streaming, permissions, queueing, hydration and auto-title are verified in the running app. Lint, typecheck and tests pass.

---
taskId: 01M4PSWYMZH8QCXS0JZZBCM3MF
title: >-
  Rich Kleron tool results: prep fixes (round cap, oversized error, move from,
  lazy board load)
status: in-review
priority: medium
labels:
  - chat
  - kleron-mcp
workstream: WS10
workstreamId: WS10-9
order: 1
created: '2026-10-12T00:58:43.226Z'
updated: '2026-10-12T01:08:42.008Z'
---
Phase 0 of [[spec-rich-kleron-tool-results]]. Small, independent fixes that the widget phases depend on. Work on `tweaks/chat-and-command-bar-polish`, one commit.

## Scope

1. **Round cap hides MCP calls.** `chat.tools.maxVisibleCalls` (default 4) in `src/renderer/src/components/chat/RoundCardList.vue:136` keeps the *first* N groups of a round, so Kleron calls late in a round hide behind "Show all". Show the most recent N instead, and exempt Kleron tools (`kleronOp()` in `src/renderer/src/utils/toolPartUi.ts`) from the cap.
2. **Plain-text oversized-result error.** Claude sometimes returns `Error: result (N characters …) exceeds maximum allowed tokens. Output has been saved to <path>` with no `<persisted-output>` tag. Map it to the `persisted` block in `src/renderer/src/utils/toolResultBlocks.ts` (size + path, no preview). Add a test.
3. **`move_card` previous column.** The result is `kanbanCardSummary(card)` with no origin (`src/main/kleron-tools/kanban.ts` ~line 413). Add an additive `previousStatus` field so the chat can render From → To, including from persisted history.
4. **Kanban store loads only when the panel mounts.** `KanbanPanel.vue:419` is the only caller of `kanban.initBoard()`, and `initBoard()` also *creates* the board on disk. Add an idempotent `ensureLoaded()` to `src/renderer/src/stores/kanban.ts` that loads (never creates) and confirms the `kanban:changed` listener is live without the panel. Chat widgets call this.

## Done when

- Kleron tool calls stay visible in long rounds.
- The plain-text error renders as "Output too large" with Open full output.
- `move_card` results carry `previousStatus`.
- `cardByTaskId()` resolves in chat with the Kanban panel closed.
- `npm run lint && npm run typecheck` and the tests pass.

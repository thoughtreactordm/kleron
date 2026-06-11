---
taskId: 01KTS465YG1TJCD0MYFFFWQ7J1
title: C3 — Kanban renderer store + native DnD composable
status: in-review
priority: high
labels:
  - phase-c
  - renderer
  - openai
order: 2
created: '2026-06-10T19:17:26.863Z'
updated: '2026-06-11T00:27:31.017Z'
agent: openai/gpt-5.4
effort: high
branch: 0.9/c-kanban-panel
dependsOn:
  - C1
blocks:
  - C4
---
**Agent:** OpenAI `gpt-5.4` (effort: high) — self-contained renderer-state + composable logic, new files only.

**Goal:** Build the renderer-side reactive state and drag-and-drop plumbing the Kanban Panel components (C4) consume — decoupled from the Vue components so the two can be built in parallel against a stable store contract.

### Scope (new files only)
- `src/renderer/src/stores/kanban.ts` (Pinia)
- `src/renderer/src/composables/useKanbanDnd.ts`

> Depends on **C1** types (`KANBAN_CARD_MIME`, `TRIAGE_STATUS`, drag payload). Import the board snapshot via the existing kanban IPC/preload bridge (`kanbanHandlers.ts`) — do not add new IPC here.

### Spec
**`stores/kanban.ts`:**
- Holds the `KanbanBoardSnapshot` (board + cards). Loads via existing `getBoard` IPC.
- Subscribes to the `kanban:changed` broadcast; **debounce ~150ms** then refetch + reconcile.
- Optimistic `moveCard(taskId, status, order)` with rollback on IPC failure; reconcile against server `updated` timestamps so a late watcher event does not clobber a newer local move.
- Getters: `cardsByColumn` (keyed by column id, sorted by `order` with stable tie-break already present in shared sort), `triageCards` (status === `triage`, grouped by `triageKind`), `cardByTaskId`.

**`composables/useKanbanDnd.ts`:**
- Native HTML5 DnD following the `src/shared/terminalDnd.ts` pattern (no new dependency).
- `dragstart` sets `KANBAN_CARD_MIME` payload `{ taskId, fromStatus }`.
- Drop handlers compute an insertion index within the target column; expose `onDrop(targetStatus, index)` → calls store `moveCard`.
- Human drag may target **any** column including `done` freely (no gating on the human path).

### Verify
- `npm run lint && npm run typecheck`
- Unit test the store's optimistic-move rollback + reconcile-by-`updated` logic and the DnD payload encode/decode if a renderer test harness exists; otherwise document a manual check for C4 to exercise.

### Lifecycle / sign-off
Branch `0.9/c-kanban-panel`. Push → **in-review**. Coordinate the store's public getter/action names with C4 up front (see [[orchestration]] "C3↔C4 contract"). Context: `docs/pkm/design.md` Phase C "Renderer".

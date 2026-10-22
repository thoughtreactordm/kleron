---
taskId: 01M4XSWQZK9MZJGGPABYSTSGSP
title: Card right-click context menu via shared action builder
status: in-progress
priority: medium
labels:
  - kanban
  - ux
  - 0.26.x
workstream: WS30
workstreamId: WS30-3
effort: medium
order: 126
created: '2026-10-14T18:13:17.425Z'
updated: '2026-10-22T15:58:56.581Z'
---
**Goal:** Make the card menu available by right-click as well as the hover ellipsis. Spec: [[spec-kanban-upgrades]] §7 A4 (decision P7).

### Current
- `KanbanCard.vue` lazy-arms a `UPopover` (`KanbanCardPopover`) on first pointerenter/focusin (`KanbanCard.vue:8-9`, `36-42`, `242-244`). The trigger is an ellipsis button shown on hover (`KanbanCardPopover.vue:4-15`).
- `KanbanStreamsView.vue:212-217` mounts the same popover in the actions cell.
- No `UContextMenu` exists anywhere under `components/panels/kanban/`.

### Scope
- Extract the popover's item model into `useKanbanCardActions` (the composable already exists; extend it) so the popover and the context menu render **the same full action set**. Don't build a thin subset (see memory: reuse KanbanCardPopover).
- Wrap `KanbanCard` (board) and the Streams view row in `UContextMenu` fed by that builder. Keep the lazy-arm perf behaviour: build items on open, not per card at mount.
- Right-click must not start a drag, and must not conflict with double-click → edit.
- Prevent `onCloseAutoFocus` where an action opens an inline input (see memory: menu close auto-focus kills inline inputs).

### Verify
- Right-click a card on the board and in Streams view: same items as the ⋯ menu, and every action works.
- No measurable mount regression on a 100+ card board.
- `npm run lint && npm run typecheck`

### Lifecycle
0.26.x patch. Push → in-review.

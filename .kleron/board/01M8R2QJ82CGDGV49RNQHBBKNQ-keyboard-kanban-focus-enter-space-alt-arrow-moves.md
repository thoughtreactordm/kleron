---
taskId: 01M8R2QJ82CGDGV49RNQHBBKNQ
title: >-
  Keyboard Kanban (focus, Enter/Space, Alt+Arrow moves, live announcements) +
  keyboard resizers, expanders & chips
status: backlog
priority: high
labels:
  - hardening
  - a11y
  - kanban
workstream: WS49
workstreamId: WS49-4
order: 83
created: '2026-12-01T05:55:05.600Z'
updated: '2026-12-01T05:55:05.600Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream D → D3, bullets 1–2 (placeholder `A11Y-4`, D8). Folds in [[accessibility-audit-2026-11]] #1 and #9.

## Scope
- **Keyboard-operable Kanban** (`KanbanCard.vue`, `KanbanBoard.vue`, `KanbanColumn.vue`) *(#1)*:
  - Cards are focusable. Enter opens a card and Space selects it.
  - Alt+Arrow reorders within a column (Up/Down) and moves across columns (Left/Right).
  - A "Move to…" entry goes in the context menu; reuse `KanbanCardPopover`.
  - A polite live region announces each move.
  - Register the shortcuts and palette entries alongside.
- **Expanders and chips**: make the clickable `div`/`span` controls in `KanbanColumn.vue:19-23`, `ChatPlanCard.vue:35`, `ChatToolCard.vue:30` and `TerminalPaneGroup.vue:38` keyboard-operable, and add `@keydown.enter`/`.space` to `ContextCardChip.vue:25` *(#9)*.
- **Resizers** (`ChatSidebar.vue:227`, `TerminalPaneGroup.vue:32`): `role="separator"`, `aria-orientation`, `aria-valuenow`, `tabindex="0"`, and arrow-key resizing.
- F2 and a context-menu entry for inline rename.

⚠ `KanbanBoard`/`KanbanCardEditor` overlap WS43 and WS25-22. Rebase on `ws43/integration`, and don't touch the hidden-mount gating, which WS25-22 owns.

## Done when
A card can be moved between columns with the keyboard alone and the move is announced. Resizers work from the keyboard. Lint, typecheck and tests pass.

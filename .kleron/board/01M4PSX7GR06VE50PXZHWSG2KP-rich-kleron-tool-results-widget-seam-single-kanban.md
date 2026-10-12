---
taskId: 01M4PSX7GR06VE50PXZHWSG2KP
title: 'Rich Kleron tool results: widget seam + single kanban card'
status: in-review
priority: medium
labels:
  - chat
  - kleron-mcp
workstream: WS10
workstreamId: WS10-10
dependsOn:
  - 01M4PSWYMZH8QCXS0JZZBCM3MF
order: 0
created: '2026-10-12T00:58:52.306Z'
updated: '2026-10-12T01:22:37.267Z'
---
Phase 1 of [[spec-rich-kleron-tool-results]]. Builds the one shared mechanism every later family plugs into, then ships the first widget. Work on `tweaks/chat-and-command-bar-polish`.

## Locked decisions

- **Data:** live from the stores, with the result payload as fallback. This is forced: single-card results are slim summaries (`taskId, title, status, priority, labels, order`), and `KanbanCard.vue` needs the full card.
- **Placement:** the widget sits inside `ChatToolCard`, under the coloured header, and stays **visible when collapsed**. When a widget renders, the existing Result section becomes a "Raw" toggle. Error results never get a widget.
- **Interactivity:** full menu. `KanbanCard.vue` already embeds `KanbanCardPopover` (reuse it, never a thin dropdown).

## Scope

1. `src/renderer/src/utils/kleronToolWidget.ts`: a pure resolver `(toolName, toolInput, resultContent, truncated) → WidgetSpec | null`, for example `{kind:'card', taskId, from?}`, `{kind:'card-list', taskIds, clipped}`, `{kind:'doc', name}`. Build on `kleronOp()`. Unit-test it.
2. `components/chat/kleron/KleronToolWidget.vue`: dispatches on `kind`. Wire it into `ChatToolCard.vue`, between the header and the body.
3. Single-card widget for `create/update/move/get_card`, `task_status/in_review/blocked` and assign/unassign. Render a compact `KanbanCard` hydrated via `cardByTaskId()` (calling `ensureLoaded()` from the prep card), falling back to the payload snapshot, with a "deleted" state when the card is gone. Handle its emits: `edit` → `useKanbanSidePanel().openCard`, `pin-to-chat` → contextCards, `delete` → reuse the board's confirm flow.
4. Known side effects to accept or neutralise: clicking selects the card on the board, and dragging from chat into a board column works (keep it).

## Done when

- A `move_card` / `get_card` call in chat shows the real card, updates live when the card changes elsewhere, and the ⋯ menu works.
- Raw JSON is still reachable.
- Lint, typecheck and tests pass. The user verifies in their dev instance (the preview tools can't render Kleron's own UI).

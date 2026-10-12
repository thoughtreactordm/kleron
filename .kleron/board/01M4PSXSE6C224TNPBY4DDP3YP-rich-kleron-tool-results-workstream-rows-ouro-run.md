---
taskId: 01M4PSXSE6C224TNPBY4DDP3YP
title: 'Rich Kleron tool results: workstream rows + Ouro run card'
status: in-review
priority: low
labels:
  - chat
  - kleron-mcp
workstream: WS10
workstreamId: WS10-13
dependsOn:
  - 01M4PSX7GR06VE50PXZHWSG2KP
order: 1
created: '2026-10-12T00:59:10.657Z'
updated: '2026-10-12T01:41:18.883Z'
---
Phase 4 of [[spec-rich-kleron-tool-results]]. Plugs into the widget mechanism from the seam card. Work on `tweaks/chat-and-command-bar-polish`.

## Scope

1. **Workstream rows** for `workstream_list` / `create` / `update`: a coloured row per workstream (`workstreamBadgeColor(ws.color)`, as in `KanbanWorkstreamPanel.vue`) with done/total progress computed live from the kanban store (`workstreamByTag`, plus the cards filtered by workstream). Use the capped preview for the list. Clicking a row opens the workstream in the Kanban panel.
2. **Ouro run card** for `ouro_run_loop` / `get_run` / `pause` / `resume` / `decide` / `stop` / `kill_run`: status badge, iteration progress, and Open in Ouro. Hook into the existing run state (`useOuroRun` / `useOuroCheckpoint` composables). Don't add a new store. Fall back to the result's `{runId, status}` when the run isn't loaded.
3. Loop CRUD (`create_loop`, `update_loop`, `list_loops`) gets a compact name/node-count summary at most. Don't build a graph preview.

## Done when

- Workstream and Ouro calls render live rows or cards with working Open actions.
- Lint, typecheck and tests pass. The user verifies in their dev instance.

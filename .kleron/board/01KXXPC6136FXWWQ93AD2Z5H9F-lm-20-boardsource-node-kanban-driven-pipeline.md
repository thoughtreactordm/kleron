---
taskId: 01KXXPC6136FXWWQ93AD2Z5H9F
title: LM-20 · BoardSource node (kanban-driven pipeline)
status: in-progress
priority: medium
labels:
  - kanban
  - runtime
  - integration
workstream: WS13
workstreamId: WS13-19
dependsOn:
  - 01KXXP9RDFD50Q9QRQV3088CA9
  - 01KXXPB2E4D1N4WGSAGTB70ASN
effort: medium
order: 3
created: '2026-07-19T17:21:56.258Z'
updated: '2026-07-24T17:38:30.922Z'
---
**Phase 7 — Board integration. Bridges the board-driven-pipeline idea into the graph.**

**Intent:** Iterate cards from a kanban column and move them through stages as the loop progresses.

**Touch:** `BoardSource` node component + runtime handling + `KanbanService` integration.

**Reuse:** `KanbanService.listCards({status})`, `moveCard(taskId, status)`, and progress reporting (existing MCP `report_progress`).

**AC:** a run over a column processes each card, moving it across columns as stages complete, with progress reported on each card.

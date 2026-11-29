---
taskId: 01M8JR00RE2FBN81G9YSCPY8AH
title: >-
  Spec spine data: workstream `spec`, card `specRef`/`plannedFrom`/`planned`,
  MCP fields
status: in-progress
priority: high
labels:
  - v1
  - spine
workstream: WS43
workstreamId: WS43-1
order: 0
created: '2026-11-29T04:11:16.108Z'
updated: '2026-11-29T23:32:24.659Z'
---
Spec: [[spec-spec-to-ship]] §v1 A (K5, K34, K40, K47).

Add the data fields the spec spine needs, and expose them to agents.

- `KanbanWorkstream.spec?: string` (a wiki doc name) in `src/shared/kanban.ts`, persisted in `workstreams.json` by `WorkstreamService`.
- `KanbanCard.specRef?: string` (an anchor link such as `spec-hub#H21` or `spec-x#^csv-writer`), `plannedFrom?: string` (the planning card's taskId) and `planned?: string[]` (on a planning card: the cards it produced), all in card frontmatter through `KanbanService` (round-trip safe).
- MCP: `kleron_kanban_create_card`, `update_card` and `get_card` accept and return `specRef`, `plannedFrom` and `planned`. `kleron_workstream_create`, `update` and `list` accept and return `spec`.
- Tests: frontmatter round-trip and the tool schemas.

Touches shared types, so it serialises with WS43-6, WS43-8 and WS43-3. Lands first.

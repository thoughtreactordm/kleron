---
taskId: 01M8R2PE5YDJCF8SZSN29ZZ58K
title: Async WikiService & KanbanService I/O
status: in-progress
priority: low
labels:
  - hardening
  - perf
  - gated
workstream: WS48
workstreamId: WS48-4
workstreamDependsOn:
  - WS43
dependsOn:
  - 01M8R2P9FVSVEEWN31A72WGMYS
order: 2
created: '2026-12-01T05:54:28.668Z'
updated: '2026-12-04T21:13:42.496Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream C → C2, first bullet, last sentence (placeholder `PRF-4`, D7).

**Gated on WS43 v1 merging.** WS43 edits both `WikiService.ts` and `KanbanService.ts`. Wait for v1, or rebase cleanly on `ws43/integration`.

## Scope

- Convert `WikiService.ts` and `KanbanService.ts` from sync `fs` to `fs.promises`, following the pattern set in `PRF-3`.
- Keep write ordering and atomicity for the board and wiki files. They are git-tracked, so no torn writes.

## Done when

0 `fs.*Sync` in `WikiService.ts` and `KanbanService.ts`. Wiki create/update/rename and kanban card create/move work from the UI and over MCP. Lint, typecheck and tests pass.

---
taskId: 01M7WQVV5YCVPM43HJ8V7QBNW3
title: 'ProjectModelService: model.json, source adapters and change events'
status: backlog
priority: high
labels:
  - p2
workstream: WS3
workstreamId: WS3-15
dependsOn:
  - 01M7WQV9MMBN5S5TZW5F5YT9YJ
order: 35
created: '2026-11-20T15:05:41.819Z'
updated: '2026-11-27T16:56:20.972Z'
---
Spec: [[spec-widget-sdk-inspectors]] (§4.1, W2, W9). Use the format locked by the P0 spike.

The "project engine": the typed project model that inspectors, agent tools and widgets all read and write through.

## Scope
- Shared types in `src/shared/projectModel.ts`: `ModelType`, `ModelSource`, `RecordRef`, `ModelQuery`, `ModelChange`.
- `ProjectModelService` in main, one instance per live space root (follow the per-root pattern in `pmWatchers.ts`). It loads and validates `.kleron/model.json` and reports errors through `notifyError`.
- Adapters: `json-file`, `json-dir`, `frontmatter`, and `sqlite` **read-only**. Declarative sources only (W9): never import or evaluate project code.
- Query: filter, sort, limit and cursor paging. `get` by `RecordRef`.
- Writes (JSON and front-matter only): validated against the schema, idempotent content-signature writes (as the PM files do). SQLite rejects writes in v1.
- Change events: map `FileWatcherService` `fs:changed` to types by path. Poll SQLite only while something is subscribed. Broadcast `model:changed` tagged with the space, like the other space-aware events.
- IPC `model:*` handlers and the preload bridge.
- No `model.json` means no model. Never guess at types.

## Done when
- Unit tests per adapter against the P0 fixtures: query, get, schema-rejected write, idempotent write, change mapping.
- Main-process tests stay Electron-free (no transitive `electron` import).
- `npm run lint && npm run typecheck` pass.

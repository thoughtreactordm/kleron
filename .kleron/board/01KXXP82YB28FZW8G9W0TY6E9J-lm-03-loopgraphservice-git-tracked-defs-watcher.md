---
taskId: 01KXXP82YB28FZW8G9W0TY6E9J
title: LM-03 · LoopGraphService (git-tracked defs + watcher)
status: in-progress
priority: high
labels:
  - persistence
  - main
workstream: WS13
workstreamId: WS13-4
dependsOn:
  - 01KXXP7FPPMC3EBR9WRQW01CD4
effort: medium
order: 3
created: '2026-07-19T17:19:42.026Z'
updated: '2026-07-23T22:13:14.214Z'
---
**Phase 1 — Persistence (main).**

**Intent:** CRUD + durable storage for Ouro graph definitions as git-tracked files.

**Touch:** new `src/main/services/loop/LoopGraphService.ts` (create/read/update/list `.kleron/loops/*.ouro.json`) + `LoopWatcher.ts`.

**Reuse:** copy `KanbanService` **idempotent content-signature write** (no git churn on no-op save, per kleron-pm-files-tracked memory); mirror `KanbanWatcher`/`WikiWatcher` for file-change events.

**AC:** create/read/update/list round-trips; re-saving an unchanged graph writes nothing; watcher emits on external edits.

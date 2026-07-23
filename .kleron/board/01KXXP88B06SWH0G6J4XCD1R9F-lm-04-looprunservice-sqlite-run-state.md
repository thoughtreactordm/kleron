---
taskId: 01KXXP88B06SWH0G6J4XCD1R9F
title: LM-04 · LoopRunService + SQLite run state
status: in-progress
priority: high
labels:
  - persistence
  - main
workstream: WS13
workstreamId: WS13-5
dependsOn:
  - 01KXXP7FPPMC3EBR9WRQW01CD4
effort: high
order: 4
created: '2026-07-19T17:19:47.552Z'
updated: '2026-07-23T22:23:07.518Z'
---
**Phase 1 — Persistence (main). The durability the delegate queue lacks.**

**Intent:** Persist run + iteration state so a loop survives an app restart (delegate is in-memory only).

**Touch:** new `src/main/services/loop/LoopRunService.ts`; SQLite tables `loop_runs`, `loop_iterations`; migration under `src/main/services/migrations/`.

**Reuse:** `ChatDatabase.ts` connection/migration pattern.

**Lifecycle:** `create / start / pause / resume / stop / kill`; persist `RunState` + `IterationRecord[]`.

**AC:** run row persists; iteration history recorded; after app restart, `resume` restores `RunState` (status/iteration/activeNode).

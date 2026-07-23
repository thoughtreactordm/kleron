---
taskId: 01KXXP8C7CK2YASGZWCZ5CN9XK
title: LM-06 · Executor interface + registry
status: in-progress
priority: high
labels:
  - executors
  - main
workstream: WS13
workstreamId: WS13-6
dependsOn:
  - 01KXXP7FPPMC3EBR9WRQW01CD4
effort: low
order: 5
created: '2026-07-19T17:19:51.532Z'
updated: '2026-07-23T22:30:29.048Z'
---
**Phase 2 — Executors (main). The seam that keeps orchestration local.**

**Intent:** Define the per-node execution contract + a registry so local and cloud executors are interchangeable.

**Touch:** new `src/main/services/loop/executors/` — `Executor` contract (`dispatch → ExecHandle`, `poll → ExecStatus`, `cancel`) + a registry keyed by executor id. Must support **async** handles (cloud dispatches return `pending`, not a result).

**AC:** registry resolves an executor by id; a fake executor round-trips dispatch→poll→done in a unit test.

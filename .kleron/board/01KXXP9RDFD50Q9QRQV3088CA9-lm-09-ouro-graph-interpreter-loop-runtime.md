---
taskId: 01KXXP9RDFD50Q9QRQV3088CA9
title: LM-09 · Ouro graph interpreter / loop runtime
status: in-progress
priority: high
labels:
  - runtime
  - main
  - core
workstream: WS13
workstreamId: WS13-10
dependsOn:
  - 01KXXP88B06SWH0G6J4XCD1R9F
  - 01KXXP8C7CK2YASGZWCZ5CN9XK
effort: xhigh
order: 9
created: '2026-07-19T17:20:36.782Z'
updated: '2026-07-23T22:59:24.527Z'
---
**Phase 3 — Runtime (main). THE HEART.**

**Intent:** The outer loop controller: walk nodes/edges, drive iteration, and enforce safety.

**Touch:** new `src/main/services/loop/OuroRuntime.ts`.

**Behaviour:** interpret the graph; handle `BranchNode` (route on verdict) and `LoopBackNode` (counter + until-condition — the actual loop); drive node execution through the LM-06 executor registry; persist each step via LM-04; emit `loop:run-event`s. **Hard caps** (max iterations, token/cost budget) + **kill switch** via `AbortSignal`. Must handle the `awaiting-remote` pending state from async (cloud) executors — poll rather than block.

**Reuse:** study `http-agentic/loop.ts` (`runLoop`, `maxIterations`, `AbortSignal`) and lift the pattern to graph level.

**AC:** a 3-node graph (Task→Guard→LoopBack) loops N times and stops on the cap; kill aborts mid-run; state persisted throughout.

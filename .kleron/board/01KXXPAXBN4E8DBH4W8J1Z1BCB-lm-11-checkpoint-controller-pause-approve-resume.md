---
taskId: 01KXXPAXBN4E8DBH4W8J1Z1BCB
title: LM-11 · Checkpoint controller (pause / approve / resume)
status: in-progress
priority: high
labels:
  - runtime
  - main
  - core
workstream: WS13
workstreamId: WS13-13
dependsOn:
  - 01KXXP9RDFD50Q9QRQV3088CA9
  - 01KXXP88B06SWH0G6J4XCD1R9F
effort: medium
order: 10
created: '2026-07-19T17:21:14.612Z'
updated: '2026-07-23T23:24:21.257Z'
---
**Phase 3 — Runtime (main). The checkpoint-gated supervision model.**

**Intent:** Halt the run at a gate, await a user decision, resume — the core anti-"Ralph" behaviour.

**Touch:** checkpoint hooks in `OuroRuntime.ts` + IPC decision channel (LM-05).

**Decisions:** approve / reject / edit-and-continue. Persist the paused state via LM-04 so a gate survives an app restart.

**AC:** run halts at a `HumanNode` or a paused guard; an IPC decision resumes it; paused state is restorable after restart.

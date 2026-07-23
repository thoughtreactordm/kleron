---
taskId: 01KXXPAQZTV614QJ3EZBRC7F5F
title: LM-10 · Guard engine (hybrid deterministic + LLM judge)
status: in-progress
priority: high
labels:
  - runtime
  - main
  - guards
  - core
workstream: WS13
workstreamId: WS13-12
dependsOn:
  - 01KXXP9RDFD50Q9QRQV3088CA9
  - 01KXXP966JKDCGKMSHH642JCY3
effort: high
order: 10
created: '2026-07-19T17:21:09.113Z'
updated: '2026-07-23T23:18:49.582Z'
---
**Phase 3 — Runtime (main). The differentiated primitive.**

**Intent:** Evaluate a `GuardSpec` by blending measurable predicates with LLM judgment, then act.

**Touch:** new `src/main/services/loop/GuardEngine.ts`.

**Deterministic (in-process):** iterations, wallClock, tokenBudget, costUsd, exitCode, testsPass, lintErrors, `regex(output)`, filesChanged.
**Judge (cheap local via LM-08):** rubric prompt → `continue | stop | escalate` + reason.
**Actions:** continue | pause | notify | alarm | escalate(toExecutor).

**AC:** a guard pauses the run on a tripped predicate AND on a `stop` judge verdict, each with a recorded reason surfaced to the UI.

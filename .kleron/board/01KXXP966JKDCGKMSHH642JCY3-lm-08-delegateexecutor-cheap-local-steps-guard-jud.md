---
taskId: 01KXXP966JKDCGKMSHH642JCY3
title: LM-08 · DelegateExecutor (cheap local steps + guard judge)
status: in-progress
priority: medium
labels:
  - executors
  - main
  - delegate
workstream: WS13
workstreamId: WS13-9
dependsOn:
  - 01KXXP8C7CK2YASGZWCZ5CN9XK
effort: medium
order: 8
created: '2026-07-19T17:20:18.129Z'
updated: '2026-07-23T22:55:33.322Z'
---
**Phase 2 — Executors (main). Powers cheap Task steps AND the guard LLM-judge.**

**Intent:** Route low-cost node executions and guard judgments to the existing delegate queue.

**Touch:** `src/main/services/loop/executors/DelegateExecutor.ts` implementing `Executor`.

**Reuse:** `DelegateJobService` (`start`/`await`/`status`, `CONCURRENCY_PER_CONVERSATION=4`), `runners.ts` `runKraDelegate`, `delegateId.ts` `parseDelegateId`.

**AC:** dispatch a cheap job → `IterationRecord`; a guard rubric prompt returns a structured `continue|stop|escalate` verdict usable by LM-10.

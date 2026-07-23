---
taskId: 01KXXP7FPPMC3EBR9WRQW01CD4
title: LM-01 · Ouro shared types & data shapes
status: in-progress
priority: high
labels:
  - foundations
  - types
workstream: WS13
workstreamId: WS13-1
effort: medium
order: 0
created: '2026-07-19T17:19:22.325Z'
updated: '2026-07-23T21:52:28.831Z'
---
**Phase 0 — Foundations (blocks all).**

**Intent:** Define the TS data model for Ouro loop graphs — the contract every other card builds on. No runtime.

**Touch:** new `src/shared/loop/{types,guards,executor}.ts` + barrel `index.ts`.

**Shapes:**
- `LoopNode` discriminated union: `TaskNode | GuardNode | BranchNode | LoopBackNode | BoardSourceNode | HumanNode | NotifyNode`
- `LoopGraph { id, name, nodes, edges, defaults }`, `LoopEdge`
- `GuardSpec { deterministic: Predicate[]; judge?: {model,rubric,returns}; onTrigger: GuardAction }` — actions: continue|pause|notify|alarm|escalate
- `RunState { status: idle|running|paused|awaiting-remote|done|failed|killed; iteration; budgetSpent; activeNodeId }`, `IterationRecord`
- `Executor { dispatch(NodeExecution)→ExecHandle; poll(ExecHandle)→ExecStatus; cancel(ExecHandle) }`

**AC:** compiles; exported from barrel; electron-free so vitest can import it (per vitest-no-electron-stub memory).

---
taskId: 01M8JR18RJGMW815AA7GR7DS7D
title: '`kleron_plan_propose` tool + pending-plan store + `plan` ask kind'
status: in-review
priority: high
labels:
  - v1
  - planning
workstream: WS43
workstreamId: WS43-8
dependsOn:
  - 01M8JR0V6PHV6F751NPCSYF47A
  - 01M8JR06EKS53WE9T2C6697WWR
order: 5
created: '2026-11-29T04:11:57.072Z'
updated: '2026-12-04T14:48:20.735Z'
---
Spec: [[spec-spec-to-ship]] §v1 B-lite, `kleron_plan_propose` (K10, K43).

Give the planner one tool to hand over its plan, and record that plan until the owner decides.

- MCP tool `kleron_plan_propose({ taskId, spec, anchor?, title, markdown, cards: [{ title, body, anchor?, lane: 'todo' | 'agent-todo', dependsOn?: number[] }] })` in `src/main/kleron-tools/`.
- Writes the plan section into the spec through `WikiService`: under `anchor`, as a new section in `spec`, or in a new `plan-<slug>` doc when `spec` doesn't exist (K10).
- Assigns block ids to the new anchors with `ensureAnchor` (WS43-2).
- Records a pending plan (the proposal plus the written anchors) in per-project SQLite. A second propose for the same taskId replaces the pending one.
- Raises the approval: a new `{ kind: 'plan'; taskId; spec; anchor; cards }` member of the squad ask union (`squad.ts:340`) for squad jobs, or a chat event that the inline card renders (WS43-10) for chat runs. Returns immediately.
- Refuses cards outside the planning card's space, and over-large proposals (decide the cap; spec open question 4).
- Touches shared types (the ask union), so it serialises with WS43-1, WS43-6 and WS43-3.

---
taskId: 01M5ZS5QXYDNMVTZ45FYYRR1FC
title: >-
  Timeline activity: condensed agent tool calls and text in run_events, rendered
  with ChatToolCard
status: in-review
priority: medium
labels:
  - familiar
  - ui
  - p2.5
workstream: WS31
workstreamId: WS31-30
dependsOn:
  - 01M5ZS54QREMZNB7PRZJC5487B
  - 01M5ZS5CVMFMSD2TYDGSYD2CAF
effort: high
order: 175
created: '2026-10-27T22:54:54.395Z'
updated: '2026-10-29T00:07:22.091Z'
---
**Goal:** The live timeline shows what the agent is doing, not only gate and state events. It is still not a full transcript. Spec: [[spec-familiar-summary]] S3, §4.2, §4.6.

### Scope
- **Tap:** RunEngine subscribes to stream events for its active runs through `LocalAgentExecutorDeps.onStreamEvents`, filtered to the run's conversation id. It writes condensed `activity` rows:
  - **Tool call:** `callId`, `toolName`, a one-line `summary` and a clipped `toolInput`. When the result arrives, a clipped `result` is added to the same row by `callId`.
    - Build `summary` with the same helper chat uses to fill `ToolUsePart.summary`. Find it first; don't write a second one.
  - **Assistant text:** the first ~200 characters of each *finished* message. Text deltas are never stored.
  - Each write emits the `events` topic from the live-timeline card.
- **Cap:** at most 500 `activity` rows per run (a named constant). The oldest activity rows go first, and gate and state events are never dropped.
- **Render:** in `FamiliarRuns.vue`, map `activity` rows to `ToolUsePart` / `ToolResultPart` and render them with `ChatToolCard`. Text rows and other events keep today's badge-plus-detail line.
  - `ChatToolCard`'s file, card and wiki links resolve against the open project. A run's paths live in the Familiar worktree, so resolve them there, or turn the links off for worktree paths. Don't fork the component.
  - Kleron tool calls get their rich widgets for free. Check that they render outside chat with no injected conversation context.

### Verify
- A running run's timeline shows tool rows that fill in their results. A finished run keeps its activity after a restart.
- The cap holds on a long fixture run, and gate and state events survive it.
- `npm run lint && npm run typecheck`. GUI check in your dev instance.

### Lifecycle / sign-off
PR into the P2.5 release's integration branch. Push, then In Review.

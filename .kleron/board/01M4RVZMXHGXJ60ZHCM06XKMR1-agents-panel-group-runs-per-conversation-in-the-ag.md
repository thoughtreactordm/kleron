---
taskId: 01M4RVZMXHGXJ60ZHCM06XKMR1
title: 'Agents panel: group runs per conversation in the agentRuns store'
status: in-review
priority: high
labels:
  - agents-panel
  - store
  - data-shape
workstream: WS9
workstreamId: WS9-16
order: 1
created: '2026-10-12T20:13:37.583Z'
updated: '2026-10-12T21:10:26.752Z'
---
Spec: [[spec-agents-panel-density]] (see "Data shape") · Findings **A10, A11, C3** (data side) · Decisions **D2, D8, D13** · Card 2 of 7 (no deps, parallel with card 1)

## Why
A run is one (conversation, model) pair, so a conversation that switched models shows several cards with the same title. The user decided History folds to **one row per conversation** (D2). "Active" also mixes idle sessions with running ones, and Needs input doesn't sort first (C3).

## Scope
- Add the `ConversationRunGroup` interface to `src/shared/agents/run.ts`, exactly as in the spec.
- In `src/renderer/src/stores/agentRuns.ts`, derive from the existing `runs` computed. Don't add a parallel store.
  - `conversationGroups`: newest `updatedAt` first, with structural sharing via the existing `sameItems` / `sameRun` style so unchanged groups keep identity.
  - `status`: the live run's status if one is active, else `runs[0].status`. `costUsd` is summed. `models` holds distinct `displayableModel` values, newest first. `startedAt` is the earliest, `updatedAt` the latest. Worktree and branch come from the live binding; `branch` is undefined for `MAIN_BRANCH_LABEL` (D12).
  - `needsInputGroups` (via `chatStore.conversationsNeedingInput`), `runningGroups`, `idleGroups`, `historyGroups`: disjoint, with needs-input taking precedence (D8).
  - `deleteConversationRuns(convId)` removes every run for that conversation. `clearHistory` iterates groups.
  - `deleteRun` failures go through `notifyError` (what failed, and that the record may come back on reload) instead of `console.error`.
- Leave `runningRuns`, `historyRuns` and `byConversationId` in place for now; card 4 moves the panel over.
- Unit tests for the grouping (status precedence, cost sum, model dedup, needs-input precedence) next to the existing agentRuns tests. Remember the Vitest no-electron rule.

## Acceptance
- A conversation with runs on two models yields one group with `models.length === 2` and summed cost.
- A conversation that needs input appears only in `needsInputGroups`.
- No UI changes in this card. Lint, typecheck and tests pass.

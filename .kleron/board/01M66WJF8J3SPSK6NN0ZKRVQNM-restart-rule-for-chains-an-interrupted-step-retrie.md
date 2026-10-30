---
taskId: 01M66WJF8J3SPSK6NN0ZKRVQNM
title: >-
  Restart rule for chains: an interrupted step retries if its worktree is clean,
  else the chain parks
status: todo
priority: medium
labels:
  - familiar
  - architecture
  - security
  - p2.8
workstream: WS31
workstreamId: WS31-65
dependsOn:
  - 01M66WHQ3DV7S84B04WV4CQ3K3
effort: medium
order: 29
created: '2026-10-30T17:08:58.255Z'
updated: '2026-10-30T17:09:25.896Z'
---
Spec: [[spec-familiar]] D20 (amended 2026-10-30), [[spec-familiar-chains]] "Amendments (2026-10-30)".

## Why
`RunEngine.recover()` marks runs still `running` at startup as `interrupted` with the worktree's `commits` and `dirtyFiles`, and files an inbox item (D20: resume only after you confirm). But a chain step's run that ends `interrupted` goes through the chain's ordinary failure path (`recordFailure(..., { kind: 'run' })`, then `retry: true`), so the chain queues a fresh-session retry on the same card branch on its own, on top of whatever the cut-off session left behind.

## Change
- In the chain step evaluation (the branch that records `kind: 'run'` failures), treat an `interrupted` run whose `recovery.stopReason` is the restart reason (`RESTART_REASON`) specially:
  - **Clean** (no `recovery.dirtyFiles`): retry as today, with a fresh session and a Previous attempt note saying Kleron restarted mid-step. Commits already on the card branch stay.
  - **Dirty**: don't retry. Park the chain with the existing `chain` inbox item and the message "Kleron stopped while <card> had uncommitted changes", plus the dirty file list. Actions: **Retry** (keeps the changes and tells the new session they are there), **Discard changes and retry** (resets the uncommitted files first), Skip card, Continue in chat, Stop chain.
- Keep the run's own inbox item out of the feed when the chain item covers it (as `listInbox` already does for failed steps).
- An `interrupted` run from another cause (a timeout after writes) keeps today's behaviour.
- Update the retry wording in [[spec-familiar-chains]] §4.7 to match.

## Acceptance
- Kill Kleron while a chain step has uncommitted edits: on restart the chain parks with the dirty-files message and both retry actions, and nothing runs on its own.
- Kill it between commits (clean tree): the chain retries the step on its own.
- Unit tests for both paths in `runEngine.test.ts`. Lint, typecheck and tests pass.

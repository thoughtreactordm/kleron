---
taskId: 01M3CFQB10VNW1FF5V9D782KK2
title: >-
  renderer: batch-trim subagent steps at the cap and stop replacing task objects
  on every step
status: in-review
priority: medium
labels:
  - renderer
  - performance
  - subagents
workstream: WS25
workstreamId: WS25-4
effort: low
order: 13
created: '2026-09-25T14:32:47.377Z'
updated: '2026-09-25T20:51:21.460Z'
---
Two per-step costs in `src/renderer/src/stores/backgroundTasks.ts`, both on the IPC callback path.

## 1. The step trim becomes 30× slower at the cap

At `:144-147`, once a subagent passes `MAX_SUBAGENT_STEPS = 500`, every new step runs `steps.splice(0, 1)` on a **reactive** array. That shifts 499 elements through Vue's proxy traps each time.

- **Measured** (`docs/plans/bench/bgsplice.spec.ts`, `splicealt.spec.ts`): 13 µs per step up to 500, then **400–438 µs per step** after. On a plain array the same operation takes 0.05 µs, and `shallowReactive` doesn't help (283 µs).
- **Fix:** trim in batches. Change the guard to `if (steps.length > MAX_SUBAGENT_STEPS + 100)`; the existing splice already trims back to the cap. Measured **4.4 µs per step**.

## 2. Fresh `subagent` / `route` objects on every step

At `:133-137`, `Object.assign(entry.task, mergeDefined(...), { subagent: <new merged object> })` swaps in a new `subagent` object whenever the event carries one.

- The unregistered-snapshot path sends `subagent` on every step (`StreamParserService.ts:271-286`).
- Routed delegates re-send `route` on every step (`DelegateJobService.ts:338,368`).
- Every computed that reads `task.subagent.*` or `task.route` therefore re-runs on every step. **Measured:** 1,000 of 1,000 steps re-ran a `task.subagent.role` computed on that path (`bgtasks.spec.ts`). The main registered path measured 0.
- **Fix:** merge into `entry.task.subagent` in place, and skip `startedAt` / `route` when unchanged. That is the rule the store already states in the comment at `:128-130`.

## Test

- Pushing 700 steps leaves at most 600 and at least 500. The newest step is always last.
- A step event carrying an identical `subagent` doesn't change the object identity of `task.subagent`.

## Verification

Re-run `bgsplice` and `bgtasks`, then `npx vitest run src/renderer/src/stores` and `npm run lint && npm run typecheck`.

Report: findings S2 and S4.

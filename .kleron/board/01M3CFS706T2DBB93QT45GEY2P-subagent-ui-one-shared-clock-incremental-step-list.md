---
taskId: 01M3CFS706T2DBB93QT45GEY2P
title: >-
  subagent UI: one shared clock, incremental step list, and no modal per run
  card
status: in-review
priority: medium
labels:
  - chat-ui
  - subagents
  - performance
  - renderer
workstream: WS25
workstreamId: WS25-11
effort: medium
order: 20
created: '2026-09-25T14:33:48.794Z'
updated: '2026-09-25T20:51:26.221Z'
---
Three renderer costs in the subagent views.

## 1. A 1-second timer for every caller

- `useSubagentStatus.ts:101-118` starts its own `setInterval(1000)` for each caller.
- `ChatSubagentCard.vue:95-104` passes `visible: () => true`, so every running card ticks even while collapsed. The drawer and modal add their own timer for the same task.
- `AgentRunCard.vue:366-388` hand-copies the same watch-and-interval code.
- **Result:** up to 3 timers and 3 re-renders per second for each running subagent (estimated).
- `subagentDuration(task, nowMs)` was written so rows could share one clock (comment at `:69`), but that clock was never built.
- **Fix:** add one module-level, ref-counted `now` ref in `useSubagentStatus.ts` and have `AgentRunCard` subscribe to it. Don't import `@vueuse/core`'s `useNow`: it's only a transitive dependency.

## 2. The step list rebuilds from scratch on every step

- In `SubagentDetail.vue:181-222`, `stepItems` re-walks every step and re-runs `groupRoundParts` on each append, which is quadratic over a subagent's lifetime. **Measured** about 290 µs per append at 500 steps (`docs/plans/bench/stepitems.spec.ts`).
- `:55-56` uses `:key="i"`. While the list is capped, the last slot always holds the newest item, so its card remounts and the previous card's expand state carries over to the new item. `RoundCardList.vue:8,32,52` (`gIdx`) has the same problem.
- This only costs anything while a card is expanded or the drawer or modal is open. Nuxt UI's `Collapsible` unmounts hidden content.
- **Fix:** build incrementally. Keep finished groups and re-group only the trailing round, following the per-step `htmlFor` WeakMap cache already in this file. Key on `toolUse.callId`, falling back to the source step index.

## 3. A closed modal mounted in every run card

- `AgentRunCard.vue:215-220` mounts a closed `SubagentModal` in every card across the full Agents history. That's about 10 reactive effects plus one UModal root per card, or about 1,000 effects per 100 runs (estimated).
- **Fix:** hoist one modal to `AgentsPanel`, the one-per-owner pattern `ChatWaitingBar.vue:106-112` already uses.

## Verification

Re-run `stepitems`, then `npx vitest run src/renderer/src/components/chat src/renderer/src/composables`, then `npm run lint && npm run typecheck`. Live: run several parallel subagents, expand a card and open the drawer. Check that the durations still tick and a card's expand state stays with its own item.

Report: findings C3/S7, S3, C11 (and C10's keys).

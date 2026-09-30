---
taskId: 01M3D2VW79F1B7R4PRX691B5ZC
title: 'agents panel: stop re-rendering every run card on each streamed event'
status: done
priority: high
labels:
  - renderer
  - performance
  - agents-panel
workstream: WS25
workstreamId: WS25-17
order: 24
created: '2026-09-25T20:07:19.001Z'
updated: '2026-09-28T15:00:00.000Z'
---
**While any agent streams, the Agents panel re-renders its entire run list about every 2 s, and each re-render blocks the renderer for about 70 ms. Typing falls behind while a reply streams (keystrokes measured up to 2.6 s late on 2026-09-25 at 19:24).**

## Measured (dev, `perf:vue`, 2026-09-25 19:57, one reply streaming, `typing: false`)

| Component | Per patch | Count per ~5 s burst |
|---|---|---|
| `<AgentsPanel>` patch | 64–73 ms | 2–8 |
| `<AgentRunCard>` patch | ~12 ms | 11–42 |

Grep the dev log: `Select-String -Path "$env:APPDATA\Kleron-dev\logs\diagnostics.jsonl" -Pattern '"perf:vue"'`. The `data.byComponent` field ranks components by total time.

## Cause (read, not yet proven by a fix)

`src/renderer/src/stores/agentRuns.ts`:
- `ingestEvent` (~line 120) calls `ensureMetrics` for **every parser event**, which bumps `m.updatedAt` (~line 106). Every streamed event therefore invalidates `runs`.
- `runs` (~line 191) is one computed that rebuilds a **new `AgentRun` object for every run in history** on each recompute. `runningRuns` / `historyRuns` (~239-246) then return new arrays.
- `AgentsPanel.vue:54-87` renders both lists with `v-for`, and each `<AgentRunCard :run="run">` receives a new object. Vue patches every card, not just the live one.
- Also O(runs × conversations): `summaries.find((c) => c.id === convId)` inside the loop (~line 210).

## Work

1. **Structural sharing in `runs`.** `AgentRun` is all primitives (`conversationId, terminalId, model, agentLabel, agentIcon, title, status, worktreeId, branch, costUsd, turnCount, filesChanged, startedAt, updatedAt`). Keep a `Map<runKey, AgentRun>` of the previous pass. Build the candidate object, and if every field matches the previous one, push the previous object instead. Vue 3.4+ computed getters receive the previous value (`computed((prev) => ...)`), so also return `prev` when the resulting array has the same items in the same order. Apply the same "same items → return prev" rule to `runningRuns` and `historyRuns`.
2. Replace the per-run `summaries.find` with a `Map` of `chatStore.conversations` built once per pass.
3. Check whether `updatedAt` needs millisecond precision for sorting. If the card only shows it coarsely, consider not bumping it on every event (e.g. only when the second changes). Measure before and after; don't change sorting semantics without a test.
4. Profile a single `<AgentRunCard>` patch (~12 ms is high for one card). Look at `AgentRunCard.vue`: the shared clock (`useSharedNowWhile`, ticks once a second while active) and `backgroundTasksStore.subagentsFor(convId)`, which builds a new array on every call. If the card's template reads it directly, memoize it in a computed.

Also measure the history size you test with. The cost scales with the number of history runs, and Stephen's install has many.

## Test

- Unit (`src/renderer/src/stores/__tests__/agentRuns.test.ts`, which already has run-derivation tests):
  - After an event for conversation A, the `AgentRun` object for conversation B is `toBe` the same object as before.
  - `historyRuns` returns the same array when only the live run changed.
  - The live run's object does change, with the new `updatedAt` and cost.
  - Remove the reuse and confirm these tests fail.
- Live: with diagnostics on (dev), stream a long reply while the Agents panel is open. `<AgentsPanel> patch` should drop well below 16 ms, and only one `<AgentRunCard>` patch should appear per update.

## Note

The `perf:vue` observer that produced these numbers is **uncommitted** in the main checkout: `src/renderer/src/diagnostics/install.ts` (`installSlowRenderObserver`, dev-only, diagnostics-gated, turns on `app.config.performance`) and `report.ts` (`slowRenderReport`). Commit it with or before this card so the live test has a tool.

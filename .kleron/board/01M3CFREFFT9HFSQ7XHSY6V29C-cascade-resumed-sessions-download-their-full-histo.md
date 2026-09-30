---
taskId: 01M3CFREFFT9HFSQ7XHSY6V29C
title: 'cascade: resumed sessions download their full history twice on the first turn'
status: in-review
priority: low
labels:
  - antigravity
  - cascade
  - rpc
workstream: WS25
workstreamId: WS25-8
effort: low
order: 17
created: '2026-09-25T14:33:23.682Z'
updated: '2026-09-25T20:51:24.227Z'
---
**On a resumed session with MCP enabled, the first turn fetches the whole trajectory from offset 0 twice.**

1. `start()` sets `trajectoryCursor: null` (`src/main/adapters/antigravity/session.ts:426`).
2. `warmMcp` fetches from `carried = 0` (`:762-770`) only to count the existing steps.
3. `waitForWarmupSettled` (`:806-828`) then learns the new trajectory length but never records it.
4. `driveTurn` therefore gets `carried = undefined` (`:911-921`), and `protocol.run()` fetches from offset 0 again (`AntigravityCascadeProtocol.ts:1177-1183`).

## Cost

Once per resumed session. For a 500-step history, that's about 2 MB serialised and transferred twice. The client-side parse is only 1.1 ms (measured, `docs/plans/bench/agHistoryParse.spec.ts`), so the cost is mostly server and transfer (estimated).

## Work

- Have `waitForWarmupSettled` return the cursor (`fromIndex + steps.length`) along with its settled flag.
- Record it with the existing `rememberTrajectory(entry, cascadeId, { cursor }, undefined)`, so `driveTurn` picks it up as `carried`.
- Hold the cursor from `warmMcp`'s first fetch too, so a later warm-up retry doesn't re-count from 0.

## Test

In `sessionWarmup.test.ts`: after a warm-up on a resumed cascade with N existing steps, the first `run()` receives `cursorHint = N + warmupSteps`, and `getCascadeTrajectorySteps` is never called with offset 0 twice.

## Verification

`npx vitest run src/main/adapters/antigravity`, then `npm run lint && npm run typecheck`.

Report: finding A2.

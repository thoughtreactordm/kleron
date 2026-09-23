---
taskId: 01M33VP2MV2Y80EW8ENSZPYNNV
title: >-
  CascadeProtocol: Resilient RPC polling, leak-free cancellation & interaction
  timeouts
status: done
priority: high
labels:
  - antigravity
  - protocol
  - network
  - error-handling
workstream: WS21
workstreamId: WS21-2
order: 14
created: '2026-09-22T06:08:39.059Z'
updated: '2026-09-23T15:10:09.363Z'
---
**Target File:** `src/main/adapters/antigravity/AntigravityCascadeProtocol.ts`

### Findings Covered
- [x] **F-03 (High) [Completed in 96b11d6e]:** Zero-retry on transient RPC poll failures & cascade leakage server-side (lines 803–814, 954–964, 988–992). Added 3-retry loop with exponential backoff on transient `getCascadeTrajectorySteps` poll failures before treating as fatal error.
- [x] **F-07 (Medium) [Completed in 236bfb5a]:** Indefinite handler await & 10-minute busy-polling hang on `STATUS_WAITING` steps. `handler()` is now raced against `userInteractionTimeoutSeconds` (the same budget the server was told to honour), and an answered step still WAITING after `POST_ANSWER_WAIT_MS` (45s) gives up instead of riding the 600s pending budget.
- [x] **F-11 (Low) [Completed in 236bfb5a]:** Cancel invocation destroyed prematurely when using an already-aborted signal. `giveUp()` now uses `AbortSignal.timeout(5000)`, so the cancel still reaches the server on abort-driven paths.
- [x] **F-13 (Low) [Completed in 96b11d6e]:** Poll delay does not respond to `AbortSignal` (lines 308–310, 921). Made `delay(ms, signal)` abort-aware so abort signals resolve sleep immediately.

### Proposed Fixes
1. [x] Implement retry tolerance for `getCascadeTrajectorySteps` (3 retries with backoff) before failing (completed).
2. [x] Ensure any unrecoverable error during `consume()` calls `this.giveUp(...)` to cancel the server-side cascade (completed — the poll-retries-exhausted path). `run()`'s own two failure points (the pre-send cursor capture and `sendUserCascadeMessage`) are deliberately left alone: both happen before the turn exists server-side, so there is nothing to cancel.
3. [x] Enforce a client-side timeout on `handler()` matching `userInteractionTimeoutSeconds` (completed).
4. [x] Limit the post-answer waiting duration to 45s instead of 10 minutes before giving up (completed).
5. [x] In `giveUp()`, use a dedicated timeout signal (`AbortSignal.timeout(5000)`) for `cancelInvocation` (completed).
6. [x] Connect `delay()` to `AbortSignal` to resolve immediately upon abort (completed).

### Verification
- Unit test transient network error on poll retries successfully.
- Unit test unrecoverable error triggers `cancelInvocation` — see `cascadeProtocolHardening.test.ts`, which also asserts the cancel signal is never the (already-aborted) turn signal.
- Unit test timeout on hanging interaction handler, and on an answered step the server never moves.
- `npm run lint && npm run typecheck && npm run test:run` — clean.

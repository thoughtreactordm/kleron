---
taskId: 01M33VP2MV2Y80EW8ENSZPYNNV
title: >-
  CascadeProtocol: Resilient RPC polling, leak-free cancellation & interaction
  timeouts
status: in-progress
priority: high
labels:
  - antigravity
  - protocol
  - network
  - error-handling
order: 14
created: '2026-09-22T06:08:39.059Z'
updated: '2026-09-22T06:39:00.000Z'
---
**Target File:** `src/main/adapters/antigravity/AntigravityCascadeProtocol.ts`

### Findings Covered
- [x] **F-03 (High) [Completed in 96b11d6e]:** Zero-retry on transient RPC poll failures & cascade leakage server-side (lines 803–814, 954–964, 988–992). Added 3-retry loop with exponential backoff on transient `getCascadeTrajectorySteps` poll failures before treating as fatal error.
- [ ] **F-07 (Medium):** Indefinite handler await & 10-minute busy-polling hang on `STATUS_WAITING` steps (lines 715–730, 835–853). The client-side interaction handler has no timeout. If an answered step does not transition out of waiting server-side, the protocol busy-polls 1,200 times over 10 minutes.
- [ ] **F-11 (Low):** Cancel invocation destroyed prematurely when using an already-aborted signal (lines 763–767). In `giveUp()`, passing `abortSignal` directly causes the `CancelCascadeInvocation` RPC to be destroyed before transmission.
- [x] **F-13 (Low) [Completed in 96b11d6e]:** Poll delay does not respond to `AbortSignal` (lines 308–310, 921). Made `delay(ms, signal)` abort-aware so abort signals resolve sleep immediately.

### Proposed Fixes
1. [x] Implement retry tolerance for `getCascadeTrajectorySteps` (3 retries with backoff) before failing (completed).
2. [ ] Ensure any unrecoverable error during `consume()` or `run()` calls `this.giveUp(cascadeId, ...)` to cancel the server-side cascade.
3. [ ] Enforce a client-side timeout on `handler()` matching `userInteractionTimeoutSeconds`.
4. [ ] Limit the post-answer waiting duration to 30–60 seconds instead of 10 minutes before giving up.
5. [ ] In `giveUp()`, use a dedicated timeout signal (`AbortSignal.timeout(5000)`) for `cancelInvocation` so the RPC can complete even if the turn was aborted.
6. [x] Connect `delay()` to `AbortSignal` to resolve immediately upon abort (completed).

### Verification
- Unit test transient network error on poll retries successfully.
- Unit test unrecoverable error triggers `cancelInvocation`.
- Unit test timeout on hanging interaction handler.
- `npm run lint && npm run typecheck && npm run test:run`

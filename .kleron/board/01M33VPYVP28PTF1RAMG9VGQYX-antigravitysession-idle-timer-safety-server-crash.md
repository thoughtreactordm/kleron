---
taskId: 01M33VPYVP28PTF1RAMG9VGQYX
title: >-
  AntigravitySession: Idle timer safety, server crash watchdog & background task
  cleanup
status: in-progress
priority: high
labels:
  - antigravity
  - session
  - reliability
  - cleanup
order: 17
created: '2026-09-22T06:09:07.951Z'
updated: '2026-09-22T06:39:00.000Z'
---
**Target File:** `src/main/adapters/antigravity/session.ts`

### Findings Covered
- [x] **F-03 (High) [Completed in 96b11d6e]:** Idle timer reaps active generating turns & crashes process via uncaught exception (lines 1104–1135). Added `idleTimeoutMinutes()` helper with try/catch fallback (default 60m) and wrapped in try/catch inside `startTurn.finally` to prevent crashes or stuck send lockouts.
- [x] **F-06 (Medium) [Completed in 96b11d6e]:** Background tasks in `outstanding` leaked in `running` state on mid-turn error or generator abort (lines 680–686, 699–706). Cleaned up and abandoned outstanding tasks on unresumed fresh cascades (`!resumed`), fatal protocol errors, and turn crashes.
- [x] **F-07 (Medium) [Completed in 96b11d6e]:** Server process death while parked results in 15-minute polling blackhole (lines 777–789). Capped consecutive poll errors at 5 in `waitForBackgroundTasks()` before quietly exiting and ending the turn.
- [x] **F-08 (Low-Med):** Subagent metadata (`role`, `prompt`, `model`) clobbered on completion (lines 986–995) by replacing rather than merging `subagent`. Fixed: merged `...base.subagent` in `onSystemMessage`.
- [ ] **F-09 (Low-Med):** `tool_result` silently dropped if missing from `pendingCalls` (lines 846–848), leaving UI tool cards pending.
- [x] **F-10 (Low) [Completed in 96b11d6e]:** 2.5s hang in `delay(ms, signal)` when signal is already aborted (lines 137–147). Made `delay(ms, signal)` abort-aware.
- [ ] **F-11 (Low):** Unbounded memory growth in `knownChildren` over long sessions (lines 123, 954, 994).
- [ ] **F-12 (Low):** `this.configured` flag prevents runtime settings updates (lines 228, 237–241).

### Proposed Fixes
1. [x] Wrap idle timer settings access in try/catch fallback (60m) inside resetIdleTimer (completed).
2. [x] In `startTurn` / `consumeLeg`, call `this.abandonOutstanding(entry)` on fatal errors or unresumed fresh cascades (completed).
3. [x] Add consecutive error threshold (5 failures) in `waitForBackgroundTasks` before abandoning tasks and exiting loop (completed).
4. [x] Merge existing `subagent` properties (`...base.subagent, result: ev.content`) upon completion so role and prompt are retained (completed).
5. [ ] Emit `agent:tool-result` even if `pendingCalls.get(ev.id)` is missing.
6. [x] Guard `delay()` with abort awareness (completed).
7. [ ] Bound `knownChildren` map size. Remove `this.configured` singleton flag.

### Verification
- Unit test long-running turn is not terminated by idle timer.
- Unit test server crash during parked wait breaks out of loop promptly.
- Unit test subagent done event preserves original role, prompt, and model.
- `npm run lint && npm run typecheck && npm run test:run`

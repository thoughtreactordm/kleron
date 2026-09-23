---
taskId: 01M33VPYVP28PTF1RAMG9VGQYX
title: >-
  AntigravitySession: Idle timer safety, server crash watchdog & background task
  cleanup
status: done
priority: high
labels:
  - antigravity
  - session
  - reliability
  - cleanup
workstream: WS21
workstreamId: WS21-5
order: 17
created: '2026-09-22T06:09:07.951Z'
updated: '2026-09-23T15:10:11.759Z'
---
**Target File:** `src/main/adapters/antigravity/session.ts`

### Findings Covered
- [x] **F-03 (High) [Completed in 96b11d6e]:** Idle timer reaps active generating turns & crashes process via uncaught exception (lines 1104–1135). Added `idleTimeoutMinutes()` helper with try/catch fallback (default 60m) and wrapped in try/catch inside `startTurn.finally` to prevent crashes or stuck send lockouts.
- [x] **F-06 (Medium) [Completed in 96b11d6e]:** Background tasks in `outstanding` leaked in `running` state on mid-turn error or generator abort (lines 680–686, 699–706). Cleaned up and abandoned outstanding tasks on unresumed fresh cascades (`!resumed`), fatal protocol errors, and turn crashes.
- [x] **F-07 (Medium) [Completed in 96b11d6e]:** Server process death while parked results in 15-minute polling blackhole (lines 777–789). Capped consecutive poll errors at 5 in `waitForBackgroundTasks()` before quietly exiting and ending the turn.
- [x] **F-08 (Low-Med):** Subagent metadata (`role`, `prompt`, `model`) clobbered on completion (lines 986–995) by replacing rather than merging `subagent`. Fixed: merged `...base.subagent` in `onSystemMessage`.
- [x] **F-09 (Low-Med) [Completed in 0b21b307]:** `tool_result` silently dropped if missing from `pendingCalls`, leaving UI tool cards pending. Now always emitted — the renderer joins tool cards by `callId`, so the card exists whether or not THIS leg saw the announcing call. Routine after a park: a `resume()` leg's `pendingCalls` never saw the first leg's announcements. The miss is logged (`tool-result-unannounced`) rather than swallowed.
- [x] **F-10 (Low) [Completed in 96b11d6e]:** 2.5s hang in `delay(ms, signal)` when signal is already aborted (lines 137–147). Made `delay(ms, signal)` abort-aware.
- [x] **F-11 (Low) [Completed in 0b21b307]:** Unbounded memory growth in `knownChildren`. It is a retention map by design (a child can report a second time after its first report cleared it from `outstanding`), so nothing ever removed from it. Capped at `MAX_KNOWN_CHILDREN = 200` via a `rememberChild()` helper, evicting oldest-first — Map preserves insertion order, so the entries most likely to still report back are the ones kept.
- [x] **F-12 (Low) [Completed in 0b21b307]:** `this.configured` flag prevented runtime settings updates. The latch was never reset, so the first session of the app baked in `antigravity.overrideIdeVersion` and every later one ignored the user changing it until a restart. Flag removed; `applyAntigravityServerConfig` is idempotent by its own documented contract (`serverConfig.ts`).

### Proposed Fixes
1. [x] Wrap idle timer settings access in try/catch fallback (60m) inside resetIdleTimer (completed).
2. [x] In `startTurn` / `consumeLeg`, call `this.abandonOutstanding(entry)` on fatal errors or unresumed fresh cascades (completed).
3. [x] Add consecutive error threshold (5 failures) in `waitForBackgroundTasks` before abandoning tasks and exiting loop (completed).
4. [x] Merge existing `subagent` properties (`...base.subagent, result: ev.content`) upon completion so role and prompt are retained (completed).
5. [x] Emit `agent:tool-result` even if `pendingCalls.get(ev.id)` is missing (completed).
6. [x] Guard `delay()` with abort awareness (completed).
7. [x] Bound `knownChildren` map size. Remove `this.configured` singleton flag (both completed).

### Verification
- Unit test long-running turn is not terminated by idle timer.
- Unit test server crash during parked wait breaks out of loop promptly.
- Unit test subagent done event preserves original role, prompt, and model.
- Unit test an unannounced `tool_result` still reaches the UI, and an announced one is unchanged — `sessionHardening.test.ts`.
- Unit test the server config is re-read on every `start()`, not just the first — `sessionHardening.test.ts`.
- `npm run lint && npm run typecheck && npm run test:run` — clean.

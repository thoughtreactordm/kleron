---
taskId: 01M33VPNM49DWP44JGPDKPKPDJ
title: >-
  AntigravitySession: Turn restart race conditions, unhandled rejections &
  zombie prevention
status: done
priority: high
labels:
  - antigravity
  - session
  - lifecycle
  - concurrency
workstream: WS21
workstreamId: WS21-4
order: 16
created: '2026-09-22T06:08:58.493Z'
updated: '2026-09-23T15:10:10.896Z'
---
**Target File:** `src/main/adapters/antigravity/session.ts`

### Findings Covered
- [x] **F-01 (High) [Completed in 0b21b307]:** Unhandled Promise Rejection & race condition in `sendUser` restart paths.
  1. Both restart paths now share one `chainRestart()` helper that runs the restart whether the prior turn resolved or rejected. Note on reachability: `entry.turnPromise` is `driveTurn().then().catch().finally()`, so a rejection from `driveTurn` itself is already absorbed — the live hazard is a throw inside those settlement handlers (e.g. `broadcast` to a torn-down window), which rejected `turnPromise` and silently dropped the user's prompt.
  2. `startTurn()` now resets `entry.pendingClose = false` at the top. The card's proposed-fix list marked this done previously, but the code never did it — the flag was only ever cleared by the replaced turn's own settlement handler, which does not run when that turn had already settled before `sendUser()` set the flag.
- [x] **F-02 (High) [Completed in 96b11d6e]:** Zombie / orphaned turns started on terminated sessions (lines 570–574, 1052–1068). Added `if (entry.dead) return` at top of `startTurn()` and cleaned up old sessions on concurrent `start()` calls.
- [x] **F-04 (Medium) [Completed in 96b11d6e]:** Out-of-order lifecycle broadcast: `turn:end` / `agent:error` emitted after `stop()` has closed the session (lines 588–609, 1052–1068). Set `entry.pendingClose = true` in `stop()` when an abort controller is active to eliminate late emissions on reused terminal IDs.
- [x] **F-05 (Medium) — NOT A DEFECT, no change made.** Verified against the renderer and the sibling brand rather than patched:
  - `chat.ts`'s ingest switch handles `agent:error` with `completeAgentMessage(terminalId, true, 'error')` — sessionEnd `true`. That is a *more* complete terminus than `turn:end`, which passes `false`. The bubble is closed, the error part appended, and the session torn down.
  - `HttpAgenticSession` (`src/main/adapters/http-agentic/session.ts:404–414`) has the identical shape: `agent:error` alone on a failed turn, `turn:end` only on success or a clean interrupt. Emitting both here would diverge from the cross-brand convention and double-complete.
  - Adding `turn:end` after `agent:error` would also inflate `agentRuns`' `turnCount`, which increments on `turn:end` only.

### Proposed Fixes
1. [x] Chain restarts through `chainRestart()` (`priorTurn.catch(() => {}).then(() => this.startTurn(...))`) to guarantee execution and prevent unhandled rejections (completed).
2. [x] In `startTurn()`, explicitly reset `entry.pendingClose = false` at the top — **actually completed in 0b21b307**; the earlier tick on this line was inaccurate.
3. [x] Guard `startTurn()` with `if (entry.dead) return` to eliminate zombie turns (completed).
4. [x] Suppress emitting `turn:end` or `agent:error` on stopped sessions via `pendingClose` guard (completed).
5. [x] ~~Follow `agent:error` with `turn:end` when `ensureCascade` fails~~ — **dropped deliberately**, see F-05 above. `agent:error` is already the terminus in the renderer and across brands.

### Verification
- Unit test rapid `sendUser` while turn is unwinding starts the new turn cleanly and emits `turn:end` — `sessionHardening.test.ts`, "restarts after an interrupt and gives the new turn its own turn:end".
- Unit test `stop()` called immediately after `sendUser` prevents `startTurn` from running.
- ~~Unit test `ensureCascade` failure emits both `agent:error` and `turn:end`~~ — dropped with proposed fix 5.
- `npm run lint && npm run typecheck && npm run test:run` — clean.

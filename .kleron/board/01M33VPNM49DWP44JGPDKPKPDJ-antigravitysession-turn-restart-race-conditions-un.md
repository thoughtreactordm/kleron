---
taskId: 01M33VPNM49DWP44JGPDKPKPDJ
title: >-
  AntigravitySession: Turn restart race conditions, unhandled rejections &
  zombie prevention
status: in-progress
priority: high
labels:
  - antigravity
  - session
  - lifecycle
  - concurrency
order: 16
created: '2026-09-22T06:08:58.493Z'
updated: '2026-09-22T06:39:00.000Z'
---
**Target File:** `src/main/adapters/antigravity/session.ts`

### Findings Covered
- [ ] **F-01 (High):** Unhandled Promise Rejection & race condition in `sendUser` restart paths (lines 523–549, 588–601).
  1. `void priorTurn.then(...)` lacks a `.catch()`. Any rejection in `priorTurn` drops the user's prompt without notification and causes an unhandled rejection.
  2. If `priorTurn` settled before `entry.pendingClose = true` was set, the *new* turn inherits `entry.pendingClose === true` and suppresses `turn:end` when it finishes, permanently freezing the UI streaming message.
- [x] **F-02 (High) [Completed in 96b11d6e]:** Zombie / orphaned turns started on terminated sessions (lines 570–574, 1052–1068). Added `if (entry.dead) return` at top of `startTurn()` and cleaned up old sessions on concurrent `start()` calls.
- [x] **F-04 (Medium) [Completed in 96b11d6e]:** Out-of-order lifecycle broadcast: `turn:end` / `agent:error` emitted after `stop()` has closed the session (lines 588–609, 1052–1068). Set `entry.pendingClose = true` in `stop()` when an abort controller is active to eliminate late emissions on reused terminal IDs.
- [ ] **F-05 (Medium):** `ensureCascade` failure emits `agent:error` but leaves turn terminus incomplete (`turn:end` omitted) (lines 580–610).

### Proposed Fixes
1. [ ] Chain restarts with `priorTurn.finally(() => this.startTurn(entry, text)).catch(err => ...)` to guarantee execution and prevent unhandled rejections.
2. [x] In `startTurn()`, explicitly reset `entry.pendingClose = false` at the top (completed).
3. [x] Guard `startTurn()` with `if (entry.dead) return` to eliminate zombie turns (completed).
4. [x] Suppress emitting `turn:end` or `agent:error` on stopped sessions via `pendingClose` guard (completed).
5. [ ] Ensure a clean lifecycle envelope by following `agent:error` with `turn:end` when `ensureCascade` fails.

### Verification
- Unit test rapid `sendUser` while turn is unwinding starts the new turn cleanly and emits `turn:end`.
- Unit test `stop()` called immediately after `sendUser` prevents `startTurn` from running.
- Unit test `ensureCascade` failure emits both `agent:error` and `turn:end`.
- `npm run lint && npm run typecheck && npm run test:run`

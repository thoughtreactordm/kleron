# Antigravity Cascade Protocol & Session Hardening Plan

Address the findings across [session.ts](src/main/adapters/antigravity/session.ts) and [AntigravityCascadeProtocol.ts](src/main/adapters/antigravity/AntigravityCascadeProtocol.ts) to eliminate session lockouts, zombie turns, leaked tool cards, stale background task chips, and unhandled transport/server errors.

## Key Architectural Decisions

> [!IMPORTANT]
> **Error Event Semantic Split**:
> Protocol errors are split into `fatal: boolean`.
> - **Fatal errors** (`fatal: true`): transport throws, exhausted poll retries, watchdog `give-up`, client-stream-errors, and planner response error states. In `session.ts`, these emit `agent:error` (which finalizes the turn and session in the UI) and abandon any outstanding background tasks.
> - **Non-fatal errors** (`fatal: false`): server `ERROR_MESSAGE` steps (e.g. model self-correction or user notification) and step-mapping catch fallbacks. In `session.ts`, these are emitted as `agent:reasoning` (rendered in the chat bubble as an informational error) so the in-flight turn can continue executing without tearing down the session.

> [!NOTE]
> **Poll Retry Strategy**:
> Transient poll failures in `consume()` will retry up to 3 times with exponential backoff (e.g., 250ms, 500ms, 1000ms) before yielding a fatal error. In `waitForBackgroundTasks()`, consecutive poll failures are capped at 5 before giving up quietly and marking tasks abandoned.

---

## Proposed Changes

### Antigravity Session Layer

#### [MODIFY] [session.ts](src/main/adapters/antigravity/session.ts)

1. **Dead guard in `startTurn`**:
   - Add `if (entry.dead) return` at the top of `startTurn(entry, text)`. This prevents queued send promises (`void (entry.turnPromise ...).then(() => this.startTurn(...))`) from executing on a session that was stopped/closed while waiting.
2. **Guarded settings read for idle timeout**:
   - Add `idleTimeoutMinutes(): number` with try/catch returning default `60`.
   - Update `resetIdleTimer` to use `this.idleTimeoutMinutes()`.
   - Wrap `this.resetIdleTimer` in `startTurn`'s `.finally()` block so errors cannot throw inside `finally` and leave `pendingClose` stuck.
3. **Session boundary race in `stop()`**:
   - In `stop(conversationId)`, if `entry.abort` is active (turn in flight or parked), set `entry.pendingClose = true` before calling `entry.abort.abort()`. When `driveTurn` settles, its `.then()/.catch()` will observe `pendingClose` and skip emitting a stale `turn:end` on the terminal ID that a subsequent session might reuse.
4. **Concurrent `start()` protection**:
   - In `start()`, before saving the entry into `this.sessions`, check if `this.sessions.has(conversationId)` (which can happen if two `start()` calls ran concurrently across the async MCP issuance / project rules promises) and call `this.stop(conversationId)` to clean up the prior entry's timers and MCP session tokens.
5. **Stale background tasks cleanup**:
   - In `driveTurn`: after `ensureCascade()`, if `!resumed && entry.outstanding.size > 0`, call `this.abandonOutstanding(entry)` so tasks from a discarded trajectory don't park the new cascade.
   - In `handleProtocolEvent`: on fatal `error` events, call `this.abandonOutstanding(entry)`.
   - In `startTurn`: on `.catch()` errors, call `this.abandonOutstanding(entry)`.
   - In `waitForBackgroundTasks`: track `consecutivePollErrors`. If `consecutivePollErrors >= 5`, abandon outstanding tasks and return `'gave-up'` instead of looping for 15 minutes.
6. **Error handling split**:
   - In `handleProtocolEvent`: check `ev.fatal`.
     - If `ev.fatal !== false`: call `this.abandonOutstanding(entry)` and emit `agent:error`.
     - If `ev.fatal === false`: emit `agent:reasoning` with `content: ev.error` so the error is visible to the user without tearing down the turn or session.
7. **Ask mode timeout buffer**:
   - Add a 30s buffer to `userInteractionTimeoutSeconds` (`(this.interactionTimeoutMinutes() * 60) + 30`) to prevent the server-side interaction timeout from racing with the broker's timeout.

---

### Antigravity Cascade Protocol Layer

#### [MODIFY] [AntigravityCascadeProtocol.ts](src/main/adapters/antigravity/AntigravityCascadeProtocol.ts)

1. **Protocol event error typing**:
   - Update `CascadeProtocolEvent` error variant to `{ type: 'error'; error: string; fatal?: boolean }`.
2. **Server `ERROR_MESSAGE` step mapping**:
   - At line 541, mark the emitted error as `fatal: false`.
3. **Give-up and transport errors**:
   - In `giveUp()` and transport catches (lines 768, 812, 962, 990), mark errors as `fatal: true`.
4. **Abort-aware `delay`**:
   - Update helper `delay(ms: number, signal?: AbortSignal): Promise<void>` to listen to `signal.addEventListener('abort', ...)` and resolve immediately if aborted.
   - Pass `abortSignal` to `delay(this.pollIntervalMs, abortSignal)` in `consume()`.
5. **Poll retry with backoff**:
   - In `consume()`, wrap `getCascadeTrajectorySteps` in a retry loop: up to 3 consecutive failures with backoff (`Math.min(250 * 2**(attempt - 1), 2000)`). Only yield fatal error if retries are exhausted.
6. **Tool result-step mapping for all terminal statuses**:
   - In `mapCascadeStepToEvents()`:
     - If `status === STATUS_DONE`: emit `tool_result` (and background task / subagent spawn events).
     - For all non-DONE terminal statuses (`STATUS_ERROR`, `STATUS_CANCELED`, `STATUS_INVALID`, `STATUS_CLEARED`, `STATUS_INTERRUPTED`): emit `tool_error` with `step.error` or a clear status-based message, ensuring `pendingCalls` is cleared and the UI tool card is resolved rather than left spinning.
7. **Planner response cancel and error states**:
   - In `mapCascadeStepToEvents()` for `STEP_TYPE_PLANNER_RESPONSE`:
     - If `status !== STATUS_DONE`: suppress partial response text and emit `{ type: 'error', error: step.error?.userErrorMessage ?? 'Cascade planner step failed.', fatal: true }`.
     - If `pr.stopReason === STOP_REASON_CLIENT_STREAM_ERROR`: suppress partial response text and emit `{ type: 'error', error: 'Cascade generation cancelled.', fatal: true }`.
8. **Malformed response handling**:
   - In `consume()`: validate `const steps = Array.isArray(resp?.steps) ? resp.steps : []`.
   - In `consume()`: wrap `mapCascadeStepToEvents(step)` in a try/catch. If an unexpected step shape throws, yield `{ type: 'error', error: describeError(err), fatal: false }` rather than crashing `consume()` and bubbling an unhandled throw to `startTurn()`.

---

## Verification Plan

### Automated Tests

1. Run existing test suite to ensure no regressions:
   ```powershell
   npx vitest run src/main/adapters/antigravity
   ```
2. Add new unit tests to [session.test.ts](src/main/adapters/antigravity/__tests__/session.test.ts):
   - **Zombie turn prevention**: Call `sendUser`, `interrupt`, queue a second `sendUser`, then call `stop('c1')` before prior turn unwinds. Verify that `startTurn` exits early and does NOT emit `turn:start` or start a turn on the dead session.
   - **Guarded settings in `resetIdleTimer`**: Mock `settingsService.get` throwing for idle timeout, verify `sendUser` and `.finally()` settle cleanly and `pendingClose` is not stuck.
   - **PendingClose on stop while turn is live**: Start turn, call `stop()`, verify no late `turn:end` is emitted when the turn finishes unwinding.
   - **Concurrent `start()` cleanup**: Simulate two concurrent `start()` calls for the same conversation; verify previous timers and MCP tokens are properly revoked.
   - **Abandon outstanding on fresh cascade**: When `ensureCascade` returns `resumed: false`, verify any previously outstanding tasks are emitted as `agent:task-done` (`abandoned`).
   - **Abandon outstanding on give-up and consecutive poll errors**: When park poll fails 5 times consecutively, verify it gives up early and abandons outstanding tasks.
   - **Non-fatal error event handling**: When protocol yields `{ type: 'error', fatal: false }`, verify session emits `agent:reasoning` and does NOT emit `agent:error` or tear down session.
3. Add new unit tests to [cascadeProtocol.test.ts](src/main/adapters/antigravity/__tests__/cascadeProtocol.test.ts):
   - **Non-DONE tool step statuses**: Test that `STATUS_INVALID`, `STATUS_CLEARED`, `STATUS_INTERRUPTED`, and `STATUS_CANCELED` emit `tool_error`.
   - **Planner response error status & STOP_REASON_CLIENT_STREAM_ERROR**: Test that partial text is suppressed and a fatal error event is emitted.
   - **Malformed `resp.steps`**: Test that `{ steps: null }` or `{ steps: "invalid" }` does not hang the stall watchdog.
   - **Step mapper exception**: Test that a throwing step mapper yields a non-fatal error event and continues.
   - **Poll retry with backoff**: Test that a single transient poll failure is retried and succeeds on second attempt without aborting the leg.
4. Run full project lint and typecheck:
   ```powershell
   npm run lint && npm run typecheck
   ```

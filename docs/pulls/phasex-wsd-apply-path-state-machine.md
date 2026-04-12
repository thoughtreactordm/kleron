# Implement apply-path state machine: stash → write → HMR wait → finalize

**Branch:** `phasex/wsd-apply-path-state-machine`
**Card:** https://www.notion.so/33c735a359b281aa8458d5b755056cb8
**Phase:** Phase X — Builder Mode (WS-D: Live Edit Engine & Diff Gate)

## Summary

Implements the apply-path state machine that runs when the user presses `y` in the diff modal, writing the proposed edit to disk and waiting for HMR confirmation with a stash-based rollback safety net.

- **Apply-path state machine** (`src/main/builder/applyStateMachine.ts`) — Walks `staged → stashing → stashed → writing → written → awaiting-hmr → hmr-success|hmr-error|compile-error → (auto-reverting) → reverted | applied-final`. Each transition is logged. On success the stash ref is retained for the single-level `u` undo handler. On HMR/compile error the auto-revert flag (off by default) controls whether `git stash pop` runs automatically or the user decides manually. In `preview-only` mode the HMR wait is skipped and the edit goes straight to `applied-final`. Also exports `runUndoStateMachine` for the `u`-key undo path.
- **Git stash wrapper** (`src/main/builder/stashSnapshot.ts`) — Thin wrapper over `git stash push -u -m 'allurbase/proposal/<id>'` and `git stash pop`. Throws `GitStashError` on non-zero exit so the apply path aborts cleanly before any file is touched.
- **HMR watcher** (`src/main/builder/hmrWatcher.ts`) — Promise-based bridge over `PreviewSessionManager.onHmrSignal`. Resolves on the first conclusive signal for the edited file (`hmr-success` with matching `updatedFiles`, any `hmr-error`/`compile-error`, or timeout). Never rejects — all outcomes become typed `HmrOutcome` values for the state machine.
- **HmrSignal type + PreviewSessionManager bus** (`src/shared/builder/preview.ts`, `PreviewSessionManager.ts`) — Adds `HmrSignal` type (OQ-3 contract) and `session:hmr-signal` event. PreviewSessionManager gains `emitHmrSignal()` (WS-A writes via its Vite websocket tap) and `onHmrSignal()` (WS-D reads) for the cross-workstream signal bus.
- **Settings keys** (`src/shared/settings/schema.ts`) — Adds `builder.liveEdit.autoRevertOnHmrFailure` (boolean, default `false`) and `builder.liveEdit.hmrWaitTimeoutMs` (number, default `2000`) to schema, defaults, and definitions.
- **LiveEditEngine wiring** (`src/main/builder/liveEditEngine.ts`) — Stores `projectRoot` in `StagedProposal` (captured at propose time from the session). `apply(proposalId, sessionId)` now drives the real state machine and retains `lastApplied` for single-level undo. `undo(proposalId)` pops the stash and awaits HMR.
- **IPC handler update** (`src/main/ipc/builderProposeEditIpc.ts`) — Passes `session.projectRoot` to `engine.propose()` and `sessionId` to `engine.apply()`.

## Files Changed

- `src/main/builder/applyStateMachine.ts` — New: full apply-path and undo-path state machines; atomic write helper; line/column range replacement
- `src/main/builder/stashSnapshot.ts` — New: `stashPush` / `stashPop` wrappers with `GitStashError`
- `src/main/builder/hmrWatcher.ts` — New: `awaitHmrOutcome` Promise bridge over PreviewSessionManager HMR events
- `src/main/builder/PreviewSessionManager.ts` — Add `emitHmrSignal()` and `onHmrSignal()` methods; import `HmrSignal`
- `src/main/builder/liveEditEngine.ts` — Add `projectRoot` to `StagedProposal`; add `lastApplied` record; wire real `apply()`/`undo()` implementations
- `src/main/ipc/builderProposeEditIpc.ts` — Pass `session.projectRoot` to `propose()`; pass `sessionId` to `apply()`
- `src/shared/builder/preview.ts` — Add `HmrSignal` type and `session:hmr-signal` to `PreviewSessionEvents`
- `src/shared/settings/schema.ts` — Add `builder.liveEdit.autoRevertOnHmrFailure` and `builder.liveEdit.hmrWaitTimeoutMs` to type, defaults, and definitions

## Test Plan

- [ ] `applyStateMachine.ts` file exists and exports `runApplyStateMachine` and `runUndoStateMachine`
- [ ] Verify `stashPush` runs `git stash push -u -m 'allurbase/proposal/<id>'` with the correct label format
- [ ] Verify `atomicWrite` writes to a `<file>.allurbase-tmp-*` temp path and renames over the target (no partial writes)
- [ ] Verify HMR wait is bounded by `builder.liveEdit.hmrWaitTimeoutMs` (default 2000 ms) — change setting and confirm timeout fires accordingly
- [ ] Verify `builder.liveEdit.autoRevertOnHmrFailure` defaults to `false`: simulate HMR error, confirm edit stays applied and `u` is available
- [ ] Verify auto-revert fires when flag is `true`: simulate HMR/compile error, confirm `git stash pop` runs and state transitions to `reverted`
- [ ] Verify `preview-only` mode skips the HMR wait entirely and resolves to `applied-final` immediately
- [ ] Verify `undo(proposalId)` fails if `proposalId` does not match the most-recently applied proposal
- [ ] Verify `HmrSignal` type is exported from `src/shared/builder/preview.ts` and all four variants are present
- [ ] Verify new settings keys appear in the `builder` group with correct defaults (`false` / `2000`)

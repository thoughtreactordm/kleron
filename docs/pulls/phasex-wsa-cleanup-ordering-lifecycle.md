# Phase X WS-A — Wire cleanup ordering + lifecycle invariants

**Branch:** `phasex/wsa-cleanup-ordering-lifecycle` → `main`
**Card:** [Wire cleanup ordering + lifecycle invariants (close / before-quit / worktree-closing)](https://www.notion.so/33c735a359b281b58cffeae363f763ad)
**Phase:** Phase X — Builder Mode (sub-phase X.0, WS-A: Preview Session Layer)

## Summary

Hardens the preview session teardown path in `PreviewSessionManager` to enforce the strict cleanup ordering (debugger.detach → removeChildView → webContents.close) with production-grade guards, and wires `stopAll()` into both the window-close and app-quit lifecycle hooks so quitting AllUrBase with active previews never hangs.

- **Force-detach timeout** — A 500ms safety-net timer is armed in `disposeView` before the synchronous teardown path runs. If the path completes normally (expected in all cases), the timer is cleared immediately. If it somehow blocks (wedged CDP session), the timer force-closes the webContents to prevent a hung quit. Heavily commented per the card spec since it looks like dead code.
- **Idempotent stop()** — A `stopping` boolean on each session record prevents concurrent `stop()` calls from racing (e.g. `mainWindow.on('close')` and `app.on('before-quit')` firing back-to-back). Combined with the existing `status === 'stopped'` early-return, calling `stop()` twice in a row is always a no-op on the second call.
- **stopAll() wired to close + before-quit** — `getPreviewSessionManager().stopAll()` is called from both `mainWindow.on('close')` and `app.on('before-quit')` before PTY cleanup. Each session's `stop()` is raced against the force-detach timeout so a single hung session can't block the quit path.
- **Worktree-closing triggers session stop** — `worktree:discard` and `worktree:merge` IPC handlers now call `stopByProjectRoot()` before the worktree directory is removed, preventing orphaned dev-server PTYs and WebContentsViews pointing at deleted project roots.

## Commits

1. **feat(builder): wire cleanup ordering + lifecycle invariants for preview sessions** — Adds `FORCE_DETACH_TIMEOUT_MS`, `stopping` flag, hardened `disposeView` with force-detach timer, `stopByProjectRoot()` method, wires `stopAll()` into `index.ts` close/before-quit handlers, and wires worktree handlers to stop preview sessions before removal.
2. **fix(builder): fix line endings and formatting from lint** — Converts CRLF to LF and applies prettier auto-fixes.

## Files Changed

- `src/main/builder/PreviewSessionManager.ts` — Adds `FORCE_DETACH_TIMEOUT_MS` constant (500ms) with extensive documentation; adds `stopping` boolean to `InternalPreviewSessionRecord`; hardens `disposeView` with force-detach timer (arm before teardown, clear on completion); hardens `stop()` with `stopping` flag in try/finally; hardens `stopAll()` to race each session against the force-detach timeout; adds `stopByProjectRoot()` method for worktree-closing wiring.
- `src/main/index.ts` — Calls `getPreviewSessionManager().stopAll()` in `mainWindow.on('close')` before spike unmount and PTY cleanup; calls `getPreviewSessionManager().stopAll()` in `app.on('before-quit')` before spike unmount and PTY cleanup.
- `src/main/ipc/worktreeHandlers.ts` — Imports `getPreviewSessionManager`; `worktree:merge` calls `stopByProjectRoot(worktreePath)` before merging; `worktree:discard` calls `stopByProjectRoot(wtPath)` before removing.

## Test Plan

- [ ] Confirm cleanup ordering is strictly debugger.detach → removeChildView → webContents.close by reading `disposeView` (lines 714–789)
- [ ] Verify `isDestroyed()` guards are present on both parent BrowserWindow and child WebContentsView in `disposeView`
- [ ] Verify `stop()` is idempotent: call `stop(sessionId)` twice in a row — second call should return immediately with no errors
- [ ] Verify `stopAll()` is wired to `mainWindow.on('close')` in `src/main/index.ts`
- [ ] Verify `stopAll()` is wired to `app.on('before-quit')` in `src/main/index.ts`
- [ ] Discard a worktree that has an active preview — confirm the preview session is stopped before the worktree directory is removed
- [ ] Verify force-detach timeout constant is 500ms and is heavily commented
- [ ] Quit AllUrBase with >= 1 active preview across 10 consecutive quit cycles — confirm zero hangs and zero orphaned renderer processes

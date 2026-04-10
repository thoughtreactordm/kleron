# Build empty / crashed state handling with last-screenshot retention

**Branch:** `phasex/wsa-crashed-state-handling`
**Card:** https://www.notion.so/33c735a359b281949449e52bcf17042e
**Phase:** Phase X — Builder Mode (WS-A: Preview Session Layer)

## Summary

Add crash recovery UX to the BUILD view so that when a user's dev server dies unexpectedly, the last known good screenshot is retained and rendered alongside the error log tail and a one-click Restart button.

- **Retention screenshot loop** — While a preview session is in the `ready` state, a 5-second CDP `Page.captureScreenshot` interval writes JPEG base64 into `session.lastScreenshotDataUri`. The first frame fires immediately on ready so even a fast crash has something to render. The loop stops before view disposal on crash or stop.
- **Crash-time view teardown** — On PTY exit during `ready`/`sleeping`, the `WebContentsView` is now properly disposed (detach debugger, removeChildView, close) before the session flips to `crashed`. This prevents the "Electron hangs on quit" failure mode that WS-A lifecycle invariants warn about when a detached CDP session survives a crash.
- **Restart IPC surface** — `builder:preview:restart` threaded through IPC handler, preload contextBridge, and the preview sessions Pinia store so the crashed-state Restart button can recover a session in place without tearing down and re-creating the session record.
- **BuildCrashedState component** — Error banner with inline Restart button, full-bleed last screenshot (faded with "Last frame" overlay), and a collapsible dev-server log tail panel. Wired as the highest-precedence canvas fallback in Build.vue.
- **BuildRunButton crash awareness** — When an existing session is crashed, the top-bar button shows "Restart" and calls `restart()` in place instead of spawning a duplicate session.
- **Preview-only graceful degradation fix** — `BuildUnsupportedState` is now gated behind `!hasActiveSession` so preview-only projects can still Run and see their preview through the canvas overlay, preserving the charter section 5.4 "no source map = read-only inspector" degradation path.

## Files Changed

- `src/main/builder/PreviewSessionManager.ts` — Added screenshot capture interval (start/stop/capture helpers), crash-time disposeView call, screenshot interval field on internal record
- `src/main/ipc/builderPreviewIpc.ts` — Added `builder:preview:restart` IPC handler
- `src/preload/index.ts` — Exposed `builderPreviewRestart` via contextBridge
- `src/preload/index.d.ts` — Added type declaration for `builderPreviewRestart`
- `src/renderer/src/stores/previewSessions.ts` — Added `restart(sessionId)` action
- `src/renderer/src/components/build/BuildCrashedState.vue` — New component: crashed-state renderer with screenshot, log tail, Restart button
- `src/renderer/src/components/build/BuildRunButton.vue` — Added `isCrashed` computed, Restart label/icon, restart click handler for crashed sessions
- `src/renderer/src/views/Build.vue` — Added `crashedSession` computed, BuildCrashedState as top canvas fallback, gated preview-only behind `!hasActiveSession`

## Test Plan

- [ ] Start a Vue/Vite dev server via Run in the BUILD tab, wait for ready state, then kill the dev-server process externally (e.g. via Task Manager or terminal kill). Verify the session transitions to `crashed` and BuildCrashedState renders.
- [ ] Confirm the last known screenshot is visible in the crashed state (faded image with "Last frame" overlay). If the session was ready for at least one screenshot interval (~5s), the image should reflect the last page state.
- [ ] Confirm the dev-server log tail is visible below the screenshot in the crashed state.
- [ ] Click the Restart button in the crashed state banner or the top-bar Restart button. Verify the dev server respawns, the session recovers to `ready`, and the preview remounts.
- [ ] After crash + restart, verify AllUrBase quits cleanly with no hang (lifecycle invariant: no orphaned CDP sessions).
- [ ] Open a project with no Vite support (preview-only mode). Click Run and verify the preview still mounts through the canvas — BuildUnsupportedState should not block the running preview.
- [ ] With no session running in preview-only mode, verify BuildUnsupportedState still renders with the capability breakdown.

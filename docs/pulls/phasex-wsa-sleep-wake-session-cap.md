# Implement sleep/wake + concurrent-session cap enforcement

**Branch:** `phasex/wsa-sleep-wake-session-cap`
**Card:** https://www.notion.so/33c735a359b281a2b53ed36e0aa2912a
**Phase:** Phase X — Builder Mode (WS-A: Preview Session Layer)

## Summary

Implements resource-capped preview session lifecycle so that opening more previews than the user-configured limit transparently sleeps the least-recently-active session instead of consuming unbounded memory.

- **`sleep(id)` lifecycle transition** — Stops the screenshot capture loop, disposes the `WebContentsView` (detach CDP debugger → removeChildView → close webContents) while keeping the dev-server PTY alive. Transitions `ready → sleeping`. Idempotent on already-sleeping sessions.
- **`wake(id)` lifecycle transition** — Remounts a fresh `WebContentsView` at the session's existing URL, reattaches the CDP debugger, and restarts the screenshot capture loop. Transitions `sleeping → ready`. Enforces the session cap before waking so the limit is never exceeded.
- **Concurrent-session cap enforcement** — `enforceSessionCap()` counts `ready` sessions against `builder.maxConcurrentPreviews` and sleeps the least-recently-active excess sessions via LRU. Runs automatically when a new session reaches `ready` (in `start()`) and before `wake()` remounts. `sendCommand()` touches `lastActiveAt` so actively-used sessions are protected from eviction.
- **`builder.maxConcurrentPreviews` setting** — Added to the shared settings schema (number, default 3, range 1–10) with metadata, a new `builder` settings group, and a Builder section in the Settings UI with a numeric input control.
- **IPC + preload bridge** — `builder:preview:sleep` and `builder:preview:wake` IPC channels registered, exposed through the preload contextBridge with full type definitions.

## Files Changed

- `src/shared/settings/schema.ts` — Added `builder.maxConcurrentPreviews` to `SettingsSchema`, `SETTINGS_DEFAULTS`, `SettingsGroup`, and `SETTINGS_METADATA`
- `src/main/builder/PreviewSessionManager.ts` — Replaced `sleep()`/`wake()` stubs with full implementations; added `enforceSessionCap()` private method; wired cap enforcement into `start()` ready transition; `sendCommand()` now touches `lastActiveAt`; removed unused `notImplemented()` helper
- `src/main/ipc/builderPreviewIpc.ts` — Added `builder:preview:sleep` and `builder:preview:wake` IPC handlers
- `src/preload/index.ts` — Added `builderPreviewSleep` and `builderPreviewWake` to the preload API
- `src/preload/index.d.ts` — Added type declarations for sleep/wake preload methods
- `src/renderer/src/views/Settings.vue` — Added Builder section (nav entry, template with UFormField + UInput, computed getter/setter)

## Test Plan

- [ ] Start three preview sessions — verify all three reach `ready` and render in the BUILD view
- [ ] Start a fourth preview session — verify the least-recently-active of the first three is transparently slept (status becomes `sleeping`, its WebContentsView disappears, but its dev server PTY stays alive)
- [ ] Wake a sleeping session — verify it remounts at the same URL without restarting the dev server, CDP debugger reattaches, and screenshot capture resumes
- [ ] Verify that sleeping a session measurably drops memory (WebContents renderer process is released)
- [ ] Change `builder.maxConcurrentPreviews` in Settings → Builder — verify the new cap is respected on the next session start
- [ ] Open Settings → Builder — verify the "Max Concurrent Previews" field renders with the correct default (3) and accepts values 1–10
- [ ] Call `sleep()` on an already-sleeping session — verify it is a no-op (idempotent)
- [ ] Call `stop()` on a sleeping session — verify it tears down cleanly (kills PTY, transitions to stopped)
- [ ] Verify that a sleeping session whose dev server PTY exits transitions to `crashed` (existing PTY exit handler covers `sleeping` status)

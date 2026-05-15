# B3: IPC surface for stream sessions

**Branch:** `mx/b3-stream-ipc`
**Card:** https://www.notion.so/361735a359b281b393b1e373c189c50b
**Phase:** B: Core Transport

## Summary

Adds the five `claudeStream:*` IPC handlers and preload bridge needed for the renderer to control Claude CLI streaming sessions without touching the existing PTY-based terminal IPCs.

- **`claudeStreamIpc.ts` handler module** — New file registers five IPC handlers (`start`, `sendUser`, `interrupt`, `end`, `isAlive`) that delegate to the `ClaudeStreamSessionService` from B2. `start` returns the synthetic `terminalId`, `sendUser` writes NDJSON to stdin, `interrupt` sends SIGINT, `end` closes stdin with a SIGTERM fallback, and `isAlive` returns a boolean.
- **Main process registration** — `registerClaudeStreamHandlers()` is imported and called in `src/main/index.ts` alongside the existing IPC registrations.
- **Preload bridge** — Five `claudeStream.*` methods exposed via `contextBridge` in the preload script, plus an `onStreamIdleEnd` listener for idle-timeout cleanup events. All methods are typed in the declarations file.

## Files Changed

- `src/main/ipc/claudeStreamIpc.ts` — new file: five IPC handlers delegating to ClaudeStreamSessionService
- `src/main/index.ts` — import and call `registerClaudeStreamHandlers()`
- `src/preload/index.ts` — five bridge methods (`start`, `sendUser`, `interrupt`, `end`, `isAlive`) + `onStreamIdleEnd` listener
- `src/preload/index.d.ts` — type declarations for the new bridge surface

## Test Plan

- [ ] All five `claudeStream:*` IPC handlers are registered — app launches without errors in main-process console
- [ ] Preload bridge exposes all handlers to renderer — `window.api.claudeStream` in devtools shows `start`, `sendUser`, `interrupt`, `end`, `isAlive`
- [ ] Type declarations match the bridge — `window.api.claudeStream.isAlive('bogus')` returns `false` without crashing
- [ ] Existing `terminal:*` IPCs are unchanged — terminal panels still function normally
- [ ] Other brands' kickoff IPC paths are unchanged — non-Claude agent launches work as before

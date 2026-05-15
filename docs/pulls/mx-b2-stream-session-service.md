# B2: ClaudeStreamSession main-process service

**Branch:** `mx/b2-stream-session-service`
**Card:** https://www.notion.so/361735a359b281fc99a1eb686d3153d8
**Phase:** B: Core Transport

## Summary

Adds the `ClaudeStreamSession` main-process service — a registry of streaming Claude CLI sessions keyed by `conversationId` that spawns headless `claude` processes with `streamInputFlags`, feeds their stdout through `StreamParserService`, and emits parsed events over existing IPC channels using synthetic `stream:`-prefixed terminal IDs.

- **`ClaudeStreamSession` service** — Full public API: `start()` spawns `claude` with the correct flags and attaches the stream parser; `sendUser()` writes JSON-framed user messages to stdin; `interrupt()` sends SIGINT without killing; `stop()` performs graceful shutdown (stdin close → 5s SIGTERM fallback); `isAlive()` and `getSessionId()` provide session state queries; `stopAll()` tears down all sessions on window close.
- **Idle timer** — Each session tracks an idle timer that resets on `sendUser()` calls and stdout activity. When `chat.claudeSessionIdleTimeoutMinutes` elapses, the service broadcasts a `stream:idle-end` event and calls `stop()` to reclaim resources.
- **Main process wiring** — Service receives the `BrowserWindow` reference via `setWindow()` alongside `StreamParserService`; `stopAll()` is called during window close cleanup alongside PTY teardown.

## Files Changed

- `src/main/services/ClaudeStreamSession.ts` — new service: session registry, spawn logic, stdin protocol, idle timer, graceful shutdown
- `src/main/index.ts` — import service, wire `setWindow`, add `stopAll()` to window close handler

## Test Plan

- [ ] Verify `ClaudeStreamSession` service is created with full public API (`start`, `sendUser`, `interrupt`, `stop`, `isAlive`, `getSessionId`, `stopAll`)
- [ ] Verify the registry is keyed by `conversationId` (Map<string, SessionEntry>)
- [ ] Verify events emit via `terminal:data` / `terminal:exit` IPC with synthetic `stream:`-prefixed terminal IDs
- [ ] Verify idle timer reads `chat.claudeSessionIdleTimeoutMinutes`, resets on `sendUser` and stdout activity, broadcasts `stream:idle-end` event and calls `stop` on expiry
- [ ] Verify PTY registry (`ptyRegistry.ts`) and existing terminal services are unmodified
- [ ] Verify other agents' spawn paths (e.g. `terminal:spawn` handler) are untouched

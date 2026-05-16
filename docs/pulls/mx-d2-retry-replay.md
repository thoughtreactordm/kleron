# D2: Kill + respawn + replay for stream-session retry

**Branch:** `mx/d2-retry-replay`
**Card:** https://www.notion.so/361735a359b281ca81dad3d99f09e176
**Phase:** D: Retry

## Summary

Implements a full retry flow for Claude stream-session conversations that kills the running process, respawns a new session (attempting fast-path resume first), and falls back to replaying prior conversation history before re-sending the retried prompt.

- **Session lifecycle race fix** — Marks old `ClaudeStreamSession` entries as `dead` before spawning a replacement, preventing stale `stdout`/`stderr`/`close` handlers from corrupting the new session's state.
- **Store-level cleanup** — `removeLastTurn` now accepts an optional `cleanupConversationId` to delete removed messages from SQLite (not just splice them from the reactive array). Returns `{ userMsg, agentMsg }` for callers that need the removed content. Added `isReplayingHistory` and `replayTerminalId` refs for replay coordination.
- **Replay suppression in parser** — `routeEventToChat` checks `isReplayingHistory`; when true, only session-ID capture events pass through — all content events (reasoning, tool-use, markdown) are suppressed so replay turns don't pollute the chat UI.
- **Retry orchestration in Chat.vue** — New `retryStreamSession()` flow: kill → respawn with `--resume` → detect fast-path (session ID match) vs fallback → sequential replay of prior user turns from SQLite → send retry prompt. Includes `waitForParserEvent()` helper for Promise-based event waiting with configurable timeouts. "Reconstructing conversation history..." spinner appears only during fallback replay; prompt input is disabled throughout.

## Files Changed

- `src/main/services/ClaudeStreamSession.ts` — Added `dead` flag to session entries; guards on data/lifecycle handlers to prevent stale-process interference after respawn
- `src/renderer/src/stores/chat.ts` — `removeLastTurn` extended with SQLite cleanup and structured return; new `isReplayingHistory` and `replayTerminalId` refs exported
- `src/renderer/src/utils/stdoutParser.ts` — Replay suppression gate in `routeEventToChat` keyed on `isReplayingHistory`
- `src/renderer/src/views/Chat.vue` — `retryStreamSession()` orchestration, `waitForParserEvent()` helper, replay status indicator in template, prompt disabled during replay

## Test Plan

- [ ] Retry on Codex / Cursor / Gemini / Pi — behavior unchanged from before this branch
- [ ] Retry on Claude with stream-session flag OFF — legacy retry path, no replay UI
- [ ] Retry on Claude with stream-session flag ON, fresh session (first turn) — fast path fires, no "Reconstructing" indicator appears
- [ ] Retry on Claude with stream-session flag ON, mid-conversation — fast path when CLI retains session state; falls back to replay with "Reconstructing conversation history..." indicator when it doesn't
- [ ] "Reconstructing conversation history..." messaging never appears on fast path
- [ ] During replay, prompt input is disabled and shows "Reconstructing conversation history..." placeholder
- [ ] After replay completes, the retry prompt streams normally and prompt re-enables

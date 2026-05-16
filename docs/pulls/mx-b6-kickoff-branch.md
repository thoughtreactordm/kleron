# B6: useKickoff.ts branch point

**Branch:** `mx/b6-kickoff-branch`
**Card:** https://www.notion.so/361735a359b281eaad75c11d893a37d5
**Phase:** B: Core Transport

## Summary

Adds a stream-session branch point in `useKickoff.ts` that routes Claude chat through the new stream-json transport when the `claudeStreamInput` setting is enabled, bypassing the terminal spawn path entirely.

- **Stream-session branch point** — When `mode === 'auto'`, the agent has `supportsStreamInput`, and `chat.claudeStreamInput` is ON, kickoff checks `claudeStreamIsAlive(convId)`. If alive, it reuses the existing persistent session via `claudeStreamSendUser()`. If not, it spawns a new session via `claudeStreamStart()` with `cwd`, `model`, `effort`, and optional `resumeSessionId`, then registers the conversation in `persistentStreamConvIds` before sending the prompt.
- **Graceful fallthrough** — If the conversation ID is unavailable or the stream-session conditions aren't met, the existing terminal spawn path executes unchanged. Non-Claude agents, confirm-mode kickoffs, and flag-OFF state all bypass the branch entirely.
- **Synthetic terminal ID** — Returns `stream:${convId}` as the terminal identifier so downstream consumers can distinguish stream-session turns from PTY-backed ones.

## Files Changed

- `src/renderer/src/composables/useKickoff.ts` — Added stream-session branch point (~lines 310-350) with `claudeStreamIsAlive` / `claudeStreamStart` / `claudeStreamSendUser` integration

## Test Plan

- [ ] Flag OFF: Claude chat behaves identically to today (terminal spawn path)
- [ ] Flag ON, Codex/Cursor/Gemini/Pi/Ollama: unchanged behavior (branch not entered)
- [ ] Flag ON, Claude chat, first turn: spawns new stream session via `claudeStreamStart`, registers in `persistentStreamConvIds`, sends prompt via `claudeStreamSendUser`
- [ ] Flag ON, Claude chat, subsequent turns: reuses existing session (`claudeStreamIsAlive` returns true), sends directly via `claudeStreamSendUser`
- [ ] Confirm-mode (interactive PTY) for any brand: unchanged (mode !== 'auto', branch not entered)
- [ ] No conversation ID available: gracefully falls through to terminal path

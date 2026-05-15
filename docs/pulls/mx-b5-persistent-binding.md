# B5: Chat store — persistent terminal binding

**Branch:** `mx/b5-persistent-binding`
**Card:** https://www.notion.so/361735a359b281989499c197c82f6388
**Phase:** B: Core Transport

## Summary

Adds persistent terminal binding for Claude stream-session conversations so switching between chats keeps both processes alive, and wires the stream-session kickoff path into Chat.vue so the transport is actually used end-to-end.

- **`streamingTurnTerminalId`** — New per-turn terminal ref distinct from `activeTerminalId`. `isStreaming` and `hasActiveTerminal` check both refs, separating the transient turn terminal from the persistent conversation binding.
- **Persistent stream reattach on switch** — `switchConversation` calls `claudeStream:isAlive` for Claude stream-input conversations loaded from SQLite. If alive, the conversation is added to `persistentStreamConvIds` and `chatSession` is preserved instead of nulled. A `backgroundCurrentConversation()` helper handles all three modes (one-shot, active turn, idle persistent).
- **Stream-session kickoff in Chat.vue** — `onSubmit()` now routes to `claudeStreamStart`/`claudeStreamSendUser` when the agent supports stream input and the setting is on, instead of always falling through to `useKickoff()` (one-shot `claude -p`).
- **Turn vs session lifecycle** — `completeAgentMessage` accepts a `sessionEnd` flag; `turn:end` passes `false` (keeps background state), `agent:complete`/`agent:error` passes `true` (full cleanup). `stopCurrentTurn` uses `claudeStreamInterrupt` (SIGINT) for stream turns instead of killing the process.
- **Tab close teardown** — `deleteConversation` calls `claudeStreamEnd` and cleans up `persistentStreamConvIds` so no zombie processes survive.
- **Sort-order fix** — `resolveMessageIndex` helper resolves the correct messages array (foreground or background) for `persistMessage`, fixing -1 sort orders that caused messages to prepend at the top after switching.
- **Parser finalize race fix** — `ClaudeStreamSession` defers `finalize`/`detach` to the `close` event (after stdio flush) instead of `exit`, preventing dropped output on Opus-sized responses.

## Files Changed

- `src/renderer/src/stores/chat.ts` — `streamingTurnTerminalId`, `resolveMessageIndex`, `backgroundCurrentConversation`, updated `switchConversation`, `completeAgentMessage`, `deleteConversation`, `stopCurrentTurn`, `startNewChat`, `clearChat`, `onStreamIdleEnd` handler
- `src/renderer/src/views/Chat.vue` — stream-session kickoff path in `onSubmit()`, `ensureConversation` awaited before agent routing
- `src/renderer/src/utils/stdoutParser.ts` — differentiates `turn:end` from `agent:complete` when calling `completeAgentMessage`; always routes `turn:start` events
- `src/main/services/ClaudeStreamSession.ts` — split `exit`/`close` handlers: `exit` marks dead + clears timers, `close` runs parser finalize/detach

## Test Plan

- [ ] `streamingTurnTerminalId` introduced and wired into `isStreaming` / `hasActiveTerminal`
- [ ] Switch between two Codex conversations — works unchanged (one-shot spawn/kill)
- [ ] Switch between two Claude conversations with stream input OFF — works unchanged
- [ ] Switch between two Claude conversations with stream input ON — both processes stay alive, reattach on switch back
- [ ] No cross-talk between conversations (output routes to correct chat only)
- [ ] Close a conversation tab — its stream session is torn down, no zombie processes

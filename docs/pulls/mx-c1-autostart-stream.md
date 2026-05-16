# C1: Autostart spec → first stream-json turn

**Branch:** `mx/c1-autostart-stream`
**Card:** https://www.notion.so/361735a359b281e6ba21d28ef58b18b4
**Phase:** C: Autostart

## Summary

Migrates spec autostart to the stream-json transport so that Claude sessions spawned from a spec doc stay alive for follow-up chat, and adds supporting fixes for retry fidelity and session status visibility.

- **Stream-json spec autostart** — When Claude + stream flag is ON, `useKickoff` now creates a conversation via `ensureConversation()`, spawns a persistent session via `claudeStream:start` (with worktree isolation), and sends the assembled spec prompt as the first `sendUser` payload. Session stays alive after the first result for follow-up chat.
- **Retry content preservation** — Fixed `retryLastMessage` in Chat.vue: previously it set `input.value` to the short `displayContent` ("Spec: <title>") instead of the full spec content, so retries lost the spec. A `retryPayload` ref now carries the original full content and display label through to `onSubmit`.
- **Contextual session status icons** — Replaced the blinking dot in ChatSidebar with four distinct icons: brain (streaming/thinking), circle-check (idle/ready), circle-x (error), circle-minus (closed). The chat store tracks session end states and stdoutParser differentiates error from normal completion.

## Files Changed

- `src/renderer/src/composables/useKickoff.ts` — Added `ensureConversation()`, worktree creation, resolved cwd, and user message insertion for stream-json spec autostart path
- `src/renderer/src/views/Chat.vue` — Added `retryPayload` ref to preserve full spec content through retry instead of display label
- `src/renderer/src/stores/chat.ts` — Added `sessionEndStates` map, `recordSessionEnd()`, `clearSessionEnd()`, `getSessionStatus()` for tracking how sessions end
- `src/renderer/src/utils/stdoutParser.ts` — Differentiated `agent:error` from `agent:complete` so the store can record the correct end reason
- `src/renderer/src/components/chat/ChatSidebar.vue` — Replaced blinking dot with contextual icons (brain/check/x/minus) based on `getSessionStatus()`

## Test Plan

- [ ] Spec autostart in confirm-mode (interactive PTY) works unchanged
- [ ] Spec autostart for non-Claude brands (e.g. Codex) works unchanged
- [ ] Spec autostart for Claude with stream flag OFF works unchanged
- [ ] Spec autostart for Claude with stream flag ON: spec prompt arrives as first user message, session stays alive
- [ ] Follow-up chat works after spec autostart completes (type in chat, agent responds)
- [ ] Retry on a spec autostart message re-sends the full spec content, not just "Spec: <title>"
- [ ] Sidebar shows brain icon (pulsing) while agent is streaming
- [ ] Sidebar shows check icon (green) when session is idle between turns
- [ ] Sidebar shows x icon (red) when agent errors out
- [ ] Sidebar shows minus icon (muted) when session closes via idle timeout or completion

# E1: Replay-on-reattach service

**Branch:** `mx/e1-replay-reattach`
**Card:** https://www.notion.so/361735a359b2813d936dd950099c25d8
**Phase:** E: Cold-start Replay

## Summary

Adds lazy replay-on-reattach so that when a user sends a message to a Claude stream conversation whose process has died (app restart, session timeout), the system detects whether the CLI session can be resumed or needs a full replay of prior turns.

- **Resume-or-replay detection in `streamSessionKickoff`** — When the user submits a prompt to a dead stream session, the system starts the CLI with `--resume {savedSessionId}`, waits for the `system/init` event, and compares the returned session ID to the saved one. If they match (fast path), the prompt is sent immediately. If they differ (stale session), all prior user turns are replayed sequentially with content suppression before the new prompt is sent. The "Reconstructing conversation history..." spinner is shown during replay.
- **Agent ID persistence for cold-start validation** — `setClaudeSessionId` now also persists the `agentId` in the SQLite `sessionIds` record (as `claudeAgentId`). On cold-start or conversation switch, the agent ID is restored alongside the session ID, enabling the resume guard (`session.agentId === agent.id`) to pass correctly after app restart.

## Files Changed

- `src/renderer/src/views/Chat.vue` — `streamSessionKickoff` upgraded with init-event wait, session ID comparison, and conditional replay of prior turns before sending the new prompt; uses `worktreePath` when available
- `src/renderer/src/stores/chat.ts` — `setClaudeSessionId` persists `agentId` in `sessionIds`; `switchConversation` restores `agentId` from SQLite on load

## Test Plan

- [ ] Other brands (non-Claude) restore from SQLite exactly as today — no behavioral change
- [ ] One-shot Claude (stream flag OFF) restores exactly as today — no behavioral change
- [ ] Stream Claude (flag ON), recent conversation whose process is still alive: fast path, reattaches without replay
- [ ] Stream Claude (flag ON), aged-out conversation whose process is dead: replay fires with "Reconstructing conversation history..." progress, then sends new prompt
- [ ] Switching to a dead stream conversation does NOT eagerly replay — replay only triggers on first new user turn (lazy)

# A3: Persist Claude sessionIds to SQLite

**Branch:** `mx/a3-persist-session-ids`
**Card:** https://www.notion.so/361735a359b281dda6d5e58a75ff7b36
**Phase:** A: Foundation

## Summary

Wires the existing `sessionIds` column in the conversations table so Claude session IDs are persisted to SQLite and restored on conversation switch.

- **Persist on `system/init`** — `setClaudeSessionId` now fires a non-blocking `chatUpdateConversation` call with `{ sessionIds: { claude: sessionId } }` after updating the in-memory ref. Existing in-memory continuity (`chatSession.claudeSessionId`) is unchanged.
- **Restore on `switchConversation`** — Conversation and messages are fetched in parallel via `Promise.all`. If the persisted conversation has `sessionIds.claude`, it is restored to `chatSession.claudeSessionId`; otherwise the session resets as before.

## Files Changed

- `src/renderer/src/stores/chat.ts` — persist `sessionIds` in `setClaudeSessionId`; load `sessionIds.claude` in `switchConversation` using `Promise.all` for conversation + messages fetch

## Test Plan

- [ ] Send a message to a Claude agent — verify `sessionIds` column is written on the `system/init` event (check SQLite or observe the `chatUpdateConversation` call)
- [ ] Switch away from the conversation and switch back — verify `claudeSessionId` is restored from the database
- [ ] Verify existing in-memory `claudeSessionId` continuity is unchanged (subsequent turns within the same session still use `--resume`)
- [ ] Verify `--resume` still functions on subsequent turns within the same session
- [ ] Verify other agents' session handling (e.g. Ollama) is untouched

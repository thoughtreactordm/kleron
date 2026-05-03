# Implement Fresh Mode toggle and LLM-generated conversation titling

**Branch:** `m3/p2-fresh-mode`
**Card:** https://www.notion.so/352735a359b2816aa3e7d21ae0c88210
**Phase:** P2: Multi-Chat & Sidebar

## Summary

Adds a Fresh Mode toggle to the chat input area and automatic conversation titling via Ollama after the first agent response.

- **Fresh Mode toggle** — A `USwitch` with sparkles icon placed next to the FAFO button. When active, every send calls `startNewChat()` before dispatching the message, so each prompt lands in a fresh conversation. The toggle state is persisted via `chat.freshMode` in settings and exposed in Settings > Chat.
- **LLM-generated conversation titling** — `maybeAutoTitle()` fires after `completeAgentMessage` when the conversation has exactly one user message and one agent message. It sends a background Ollama generate request (using the `chatTitle` feature model) asking for a short title. On success, the title updates reactively in the sidebar and tab header. On failure (Ollama unavailable), the existing first-message fallback title is preserved.
- **Manual title override** — `renameConversation` now sets `titleManuallySet: true` on the conversation row. `maybeAutoTitle` checks this flag and skips auto-titling if the user has manually renamed.
- **Database migration** — Migration 002 adds a `titleManuallySet` boolean column to the conversations table, wired through `ChatDatabase.ts`, shared types, and the conversation service layer.

## Files Changed

- `src/shared/settings/schema.ts` — added `chat.freshMode` boolean setting with metadata
- `src/shared/chatDb.ts` — added `titleManuallySet` to `Conversation`, `ConversationSummary`, `UpdateConversationInput` types
- `src/main/services/migrations/sql/002_add_title_manually_set.sql` — SQL migration adding `titleManuallySet` column
- `src/main/services/ChatDatabase.ts` — wired `titleManuallySet` through row mapping, create, update, and summary queries
- `src/renderer/src/views/Chat.vue` — Fresh Mode toggle UI next to FAFO; fresh mode logic in `onSubmit`
- `src/renderer/src/stores/chat.ts` — `maybeAutoTitle()` function; `renameConversation` sets `titleManuallySet: true`
- `src/renderer/src/components/settings/SettingsChat.vue` — Fresh Mode toggle in settings UI
- `src/renderer/src/composables/useOllama.ts` — added `chatTitle` to `OllamaFeature` union type

## Test Plan

- [ ] Fresh Mode toggle is visible next to the FAFO button in the chat input area
- [ ] Toggle Fresh Mode on, send a message — a new conversation is created for that message
- [ ] Send a second message with Fresh Mode still on — another new conversation is created
- [ ] Toggle Fresh Mode off, send messages — they go to the current conversation as normal
- [ ] With Ollama running, start a new conversation and send a message — after the agent responds, the sidebar title updates to an LLM-generated title
- [ ] Stop Ollama, start a new conversation and send a message — the title remains the first-message fallback (first ~80 chars)
- [ ] Manually rename a conversation via the sidebar, then send another message — the auto-titling does not overwrite the manual title
- [ ] Open Settings > Chat — Fresh Mode toggle is present with description
- [ ] Toggle Fresh Mode in Settings, close and reopen the app — the setting persists

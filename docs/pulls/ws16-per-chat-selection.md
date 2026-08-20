# Per-chat agent / effort / FAFO (command bar leak)

**Branch:** `ws16/per-chat-selection`
**Card:** `01KYTG2WS0P0D73D0F626SAMMA` — WS16-6 · Chat command bar leaks state across chats
**Phase:** 0.9 / WS16 — related to WS10 (Chat Experience)

## Summary

Agent, effort, and FAFO are properties of a conversation, not of the app. Switching chats in the sidebar restores that chat's selections; changing them in one chat leaves every other chat alone.

Root cause: `ConversationState` already existed, but these three lived as module-level refs. They now follow the `lastSubmittedPrompt` pattern — stored on the per-conversation record, exported as focused computed get/set views so `AgentSelectorBar.vue` and other consumers keep the same names.

- **`ConversationState.agentId` / `effort` / `fafoMode`** seeded from sticky last-used (FAFO always `false`).
- **`selectedAgent`** resolves the stored id through the agent catalog, so a stale or uninstalled CLI cannot stay pinned.
- **Availability watch** walks every conversation, not just the focused one.
- **Sticky default** is one settings key, `chat.lastComposerSelection` `{ agentId, effort }`. New chats inherit it; empty `agentId` falls back to `chat.defaultModel`.
- **SQLite persistence:** agent + effort round-trip via `conversations.composerSelection` (migration `008`). FAFO does not — reload still turns it off everywhere.
- **Fresh mode stays global** (`chat.freshMode` / `ollama.numCtx` remain app settings).
- Background-turn readers (`syncPermissionMode`, `isHttpAgenticConv`) use the owning conversation's agent, not the focused one.

## Files Changed

- `src/renderer/src/stores/chat.ts` — per-conversation composer state + focused computed views.
- `src/renderer/src/stores/__tests__/chat.selection.test.ts` — isolation, sticky default, SQLite restore, CLI-uninstall fallback.
- `src/shared/settings/{types,defaults,metadata}.ts` — `chat.lastComposerSelection`.
- `src/renderer/src/components/settings/SettingsChat.vue` + `useSettingsSearch.ts` — settings UI + search.
- `src/shared/chatDb.ts` / `src/main/services/ChatDatabase.ts` / `008_composer_selection.sql` — persist agent + effort.

## Acceptance Criteria

- **Two chats retain independent agent/effort:** Met — stored on `ConversationState`, tested in `chat.selection.test.ts`.
- **Mid-stream switch does not rewrite the background chat:** Met — same test; running turn pointer stays on the owner.
- **Uninstall/hide CLI falls back in every conversation:** Met — `watch(availableAgents)` walks all states.
- **FAFO is per-chat and off after reload:** Met — in-memory only; not in SQLite or the sticky key.
- **New chat inherits sticky last-used:** Met — `newConversationState()` reads `chat.lastComposerSelection`.
- **Fresh mode unchanged (global):** Met — not moved onto `ConversationState`.
- **Lint + store tests:** Met. `typecheck:node` passes; `typecheck:web` fails on missing `auto-imports.d.ts` (pre-existing in this worktree, not introduced here).

## Test Plan

- [x] `chat.selection.test.ts` — two-chat isolation, mid-stream switch, FAFO, sticky new-chat, SQLite restore, CLI uninstall fallback
- [x] Existing `stores/__tests__/chat.*.test.ts` (77 tests in the chat files; 185 across stores)
- [x] `npm run lint` — zero errors; existing `vue/no-v-html` warnings remain
- [x] `npm run typecheck:node`
- [ ] Manual: two chats, Codex/high vs Claude/medium, switch back and forth
- [ ] Manual: start a turn in A, switch to B, change B's agent → A unaffected
- [ ] Manual: FAFO on in one chat, reload → off everywhere
- [ ] Manual: new chat inherits last composer agent + effort

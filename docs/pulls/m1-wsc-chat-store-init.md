# Ensure chat store initializes at app startup

**Branch:** `m1/wsc-chat-store-init`
**Card:** https://www.notion.so/344735a359b281aeb1b3cda5608634bf
**Phase:** M1 — The Pivot (WS-C: Chat Promotion)

## Summary

Moves chat initialization from Chat.vue component lifecycle to the Pinia store, ensuring state survives dockview preset switches that destroy and recreate panel components.

- **Ollama state lifted to store** — `ollamaSessionId`, `ollamaModels`, `selectedOllamaId`, and all Ollama methods (`submitOllamaChat`, `abortOllama`, `fetchOllamaModels`) moved from Chat.vue local refs into the chat store. The IPC token listener is now registered once in `init()` instead of on every component mount.
- **Slash commands lifted to store** — `slashCommands` ref and `loadSlashCommands()` moved to the store with a watcher on `appStore.currentProject?.path` for automatic reload on project change.
- **App-level init** — `chatStore.init()` called from `App.vue` `onMounted`, guarded by `_initialized` flag to prevent duplicate setup. Sets up Ollama token listener, fetches models, loads slash commands.
- **Chat.vue simplified** — Removed all `onMounted`/`onUnmounted` hooks for Ollama and slash commands. Component now only manages DOM-bound state (scroll, input text, slash menu selection index).

## Files Changed

- `src/renderer/src/stores/chat.ts` — Added Ollama state, slash commands, and `init()` action with idempotent guard
- `src/renderer/src/views/Chat.vue` — Removed Ollama/slash-command local state and lifecycle hooks; reads from store instead
- `src/renderer/src/App.vue` — Import `useChatStore`, call `chatStore.init()` in `onMounted`

## Test Plan

- [ ] Open a project — verify chat renders with message thread, prompt input, and agent selector
- [ ] Switch layout presets — verify chat history, agent selection, and any active Ollama streaming all survive
- [ ] Select an Ollama model, switch preset, verify the selection persists
- [ ] Type a slash command — verify slash command typeahead still works
- [ ] Change projects — verify slash commands reload for the new project
- [ ] Open DevTools → verify no duplicate IPC listener registrations

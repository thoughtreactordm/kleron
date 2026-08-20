---
taskId: 01KYTG2WS0P0D73D0F626SAMMA
title: >-
  Chat command bar leaks state across chats — agent / effort / FAFO are global
  refs
status: in-progress
priority: high
labels:
  - renderer
  - chat
  - bug
workstream: WS16
workstreamId: WS16-6
workstreamDependsOn:
  - WS10
effort: medium
order: 24
created: '2026-07-30T21:49:58.943Z'
updated: '2026-07-30T21:49:58.943Z'
---
**Agent:** _tbd_ (effort: medium) · change the model in one chat and every other chat changes with it.

**Goal:** Agent, effort and FAFO are properties of a conversation, not of the app. Switching chats in the sidebar restores that chat's selections; changing them in one chat leaves every other chat alone.

### Root cause (verified)
The chat store already has a per-conversation state mechanism — and these three selections simply don't use it.

- `ConversationState` (`stores/chat.ts:139-…`) is the per-conversation record, held in `convStates = reactive(new Map<string, ConversationState>())` (`:194`), read via `readState(convId)` (`:241`) and keyed by `keyFor(convId)` (`:236`).
- The established pattern for "focused conversation's X, writable from the composer" is right there twice:
  - `lastSubmittedPrompt` — a `computed` get/set over `readState(_currentConvId.value)` (`:297-302`).
  - `focusedPermissionMode` — a `computed` get/set over a `permissionModes` map keyed by `convKey`, with a sticky settings default (`:659-673`).
- But the leaking three are **plain module-level refs**, shared by every conversation:
  - `const selectedAgent = ref<AgentConfig | null>(initialAgent)` — `:304`
  - `const selectedEffort = ref<EffortLevel | null>(null)` — `:305`
  - `const fafoMode = ref(false)` — `:321`
- `AgentSelectorBar.vue` binds straight to those (`chatStore.selectedAgent?.id` `:10`; `chatStore.selectedEffort = opt.value` `:79`; `v-model="chatStore.fafoMode"` `:153`), so every chat renders the same values by construction.
- Note `chat.freshMode` and `ollama.numCtx` are bound to `settingsStore` — those are *intentionally* global app settings. Decide explicitly whether "Fresh mode" should also become per-chat, or stay global; do not change it by accident.

### Scope
- Add `agentId: string | null`, `effort: EffortLevel | null`, `fafoMode: boolean` to `ConversationState`, seeded in `newConversationState()` (`:178`) from the current global defaults.
- Convert `selectedAgent` / `selectedEffort` / `fafoMode` into focused `computed` get/set views over `readState(_currentConvId.value)`, exactly mirroring `lastSubmittedPrompt`. The exported store surface (`:1749-1751`) keeps its names, so `AgentSelectorBar.vue` and every other consumer need no change — that is the point of doing it this way.
  - `selectedAgent` returns an `AgentConfig`; store the **id** in `ConversationState` and resolve through the agent catalog in the getter, so a stale/uninstalled agent can't be pinned into a conversation.
- Preserve the existing availability guard: the `watch(availableAgents, …)` at `:311-315` bumps a non-runnable selection to the default. It must now run across *all* conversation states, not just the focused one.
- **Defaults for a new chat**: inherit from the last used selection (sticky, like `chat.permissionMode` does via `settingsStore.set`) rather than resetting to the app default. Sticky-default choice should be one settings key, not three ad-hoc ones.
- **Persistence:** Agent and effort round-trip through SQLite (`conversations.composerSelection` JSON column, migration `008_composer_selection.sql`) so switching chats after a restart restores that thread's picks. FAFO stays in-memory only — reload still turns it off everywhere, matching the original doc comment. Fresh mode remains a global app setting (`chat.freshMode`); it was not moved per-chat.
- `fafoMode`'s doc comment (`:317-320`) says it deliberately does not persist across reloads. Keep that property when making it per-chat.
- Audit other consumers of the three refs before flipping them — `:652`, `:697`, `:765`, `:1200`, `:1412` all read `selectedAgent`, and each needs to be reading the *right* conversation's agent, not the focused one, if it runs during a background turn.

### Verify
- Two chats open: set chat A to Codex/high, chat B to Claude/medium. Switch back and forth — each retains its own selection.
- Start a turn in chat A, switch to chat B mid-stream, change B's agent → A's running turn is unaffected and A's bar still shows A's agent on return.
- Uninstall/hide an agent CLI while two chats have it selected → both fall back to a runnable agent, neither is left on a dead selection.
- FAFO on in one chat is off in the other; reload → FAFO is off everywhere (unchanged behavior).
- New chat inherits the sticky default.
- `npm run lint && npm run typecheck`, plus the existing chat store tests in `stores/__tests__/`.

### Lifecycle / sign-off
Related to WS10 (Chat Experience) — serialize against any WS10 card touching `stores/chat.ts`. Branch `ws16/per-chat-selection`. Push → in-review.

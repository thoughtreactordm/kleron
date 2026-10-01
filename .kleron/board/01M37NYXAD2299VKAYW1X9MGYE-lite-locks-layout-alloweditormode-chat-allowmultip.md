---
taskId: 01M37NYXAD2299VKAYW1X9MGYE
title: 'Lite locks: layout.allowEditorMode + chat.allowMultipleChats enforcement'
status: in-review
priority: medium
labels:
  - experience-modes
  - layout
  - chat
workstream: WS24
workstreamId: WS24-3
dependsOn:
  - 01M37NY917H47P08CM6HTA4F7F
effort: medium
order: 25
created: '2026-09-23T17:45:34.796Z'
updated: '2026-09-29T16:40:40.772Z'
---
**Goal:** Enforce Lite's two workspace constraints as ordinary, overridable settings (decision D2): Chat Mode only, and one open chat. Both keys are added by WS24-1 with tier min nimble. Spec: [[spec-experience-modes]] § 4.3.

### Scope
- **`layout.allowEditorMode`**
  - `setWorkspaceMode` (`layout.ts`) refuses `'editor'` when the setting is false.
  - Hide the `layout:toggle-mode` command (`usePanelCommands.ts`), the header mode toggle, and its shortcut binding.
  - A watcher on the setting: if it becomes false while in Editor Mode, switch back to Chat Mode. The outgoing snapshot is persisted as usual, so nothing is lost.
  - `layout.defaultMode` resolves to `'chat'` whenever editor mode isn't allowed. Also hide or disable that control in `SettingsLayout.vue`, with a hint pointing at the allow setting.
- **`chat.allowMultipleChats`**
  - `openConversationPanel` (`layout.ts`) routes to `replaceChatZoneConversation` instead of spawning a second chat panel when the setting is false.
  - Hide "new chat panel" / split-chat affordances (palette, menus, AgentsPanel actions) when it's false. The conversation sidebar keeps working, because selecting a conversation swaps the zone occupant ("one chat" = one **open** chat).
  - A watcher: if the setting becomes false with multiple chat panels open, keep the chat-zone occupant and close the extra chat panels. Their conversations stay in history. Don't close a panel with a live streaming turn: leave it open until the turn ends, or skip it (take care with the per-conversation accessors, see [[chat-store-focused-projections-trap]]).
- Surface both settings in the Settings UI (SettingsLayout / SettingsChat) with descriptions and `useSettingsSearch.ts` entries.

### Tests
- `setWorkspaceMode` refusal and fallback.
- `openConversationPanel` routing under both values.

### Verify
- In Lite: the toggle is gone, and opening a second conversation replaces the first. Enable both settings → Editor Mode and split chats work in Lite.
- Verify in the live app with screenshots. `npm run lint && npm run typecheck` + vitest green.

### Parallelization
Touches `layout.ts`, as does WS24-2. Coordinate if both are in flight.

### Lifecycle / sign-off
Push → in-review. Needs human GUI verification.

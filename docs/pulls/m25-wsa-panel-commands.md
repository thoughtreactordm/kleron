# Add panel system commands (toggle, focus, preset switching)

**Branch:** `m25/wsa-panel-commands`
**Card:** https://www.notion.so/34c735a359b281bf985ac27c3c490b50
**Phase:** M2.5 QoL Polish — WS-A: Command Palette

## Summary

Register toggle, focus, and preset-switching commands for the full panel inventory so every panel is controllable from the command palette.

- **Layout store panel actions** — Added `togglePanel()`, `focusPanel()`, and `isPanelOpen()` actions to the layout store, moving toggle logic out of TopMenu into a shared, command-invocable location.
- **Command seeds for toggles** — Added `MenuActionId` entries and View menu items for 5 previously-missing panel toggles (Git, Editor, Preview, Insights, Chat), bringing all 10+ panels under toggle commands categorized as `Panels`.
- **Focus command seeds** — Generated focus-panel command seeds for all panels from `PANEL_METADATA`, categorized under `Panels` with labels like "Focus Terminal Panel".
- **Preset switching commands** — Generated 4 preset-switching command seeds (Planning, Building, Debugging, Review) categorized under `Layout`.
- **Command action wiring** — Created `usePanelCommands` composable that registers runtime action handlers for all toggle, focus, and preset commands; called from `App.vue` on mount.
- **Singleton command registry** — Made `useCommandRegistry` a module-level singleton with a `registerCommand()` API so runtime-only commands (focus, presets) can be added without menu entries.
- **TopMenu delegation** — Refactored TopMenu to delegate to `layoutStore.togglePanel()`/`isPanelOpen()` and use a data-driven checked-icon state map instead of per-panel conditionals.
- **Command palette UX** — Replaced the literal ">" text injection in the command palette input with a styled `UBadge` overlay for command mode, tracked via a standalone ref with backspace-to-exit and ">"-to-enter mode switching.

## Files Changed

- `src/shared/commands.ts` — Added `Panels` and `Layout` categories; recategorized panel toggles; generated focus-panel and preset-switching command seeds
- `src/shared/menuSchema.ts` — Added `MenuActionId` entries and View menu items for git, editor, preview, insights, wellbeing, and chat panel toggles
- `src/renderer/src/stores/layout.ts` — Added `togglePanel()`, `focusPanel()`, `isPanelOpen()` actions
- `src/renderer/src/composables/useCommandRegistry.ts` — Made singleton with module-level state; added `registerCommand()` for runtime-only commands
- `src/renderer/src/composables/usePanelCommands.ts` — New composable wiring all toggle, focus, and preset command actions
- `src/renderer/src/App.vue` — Calls `usePanelCommands()` on mount
- `src/renderer/src/components/TopMenu.vue` — Delegates to layout store; data-driven checked-icon state; wires new action handlers
- `src/renderer/src/components/CommandPalette.vue` — Badge-based command mode indicator replacing literal ">" text injection

## Test Plan

- [ ] Open command palette (Ctrl+Shift+P) — verify toggle commands exist for: File Explorer, Terminal, Timeline, Git, Markdown, Preview, Editor, Insights, Chat, Settings
- [ ] Execute each toggle command — verify panel shows/hides correctly
- [ ] Open command palette — verify focus commands exist for each panel
- [ ] Execute a focus command for an already-open panel — verify it comes to front
- [ ] Open command palette — verify preset switch commands: Planning, Building, Debugging, Review
- [ ] Execute each preset command — verify layout switches to the correct preset
- [ ] Verify all commands have descriptive labels (e.g., "Toggle File Explorer", "Focus Terminal Panel", "Switch to Planning Layout")
- [ ] Verify toggle commands are categorized under "Panels" and preset commands under "Layout"
- [ ] Open palette with Ctrl+Shift+P — verify ">" badge appears (not literal text in input)
- [ ] Type in command mode — verify input text is not pre-selected/cleared
- [ ] Backspace on empty input in command mode — verify badge disappears (exits to file mode)
- [ ] Open palette with Ctrl+P, type ">" — verify badge appears (enters command mode)

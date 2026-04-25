# Add context card commands (clear, pin, preview)

**Branch:** `m25/wsa-context-commands`
**Card:** https://www.notion.so/34c735a359b28196b414df04a862de8c
**Phase:** M2.5 QoL Polish

## Summary

Register three context card commands under a new "Context" category in the command palette, backed by a selection provider registry that lets panels contribute their current selection for pinning.

- **Clear All Context Cards** — `context:clear-all` command wired to `contextCardsStore.clearAll()`, removing all pinned context cards in one action.
- **Pin Current Selection** — `context:pin-selection` queries the active Dockview panel's registered selection provider (editor, terminal, or markdown) and creates a context card from whatever is currently selected. Providers are registered via `registerSelectionProvider(panelId, fn)` on the context cards store.
- **Toggle Context Card Preview** — `context:toggle-preview` flips a global `previewExpanded` flag on the store. When enabled, `ContextCardChip` renders inline preview text (line-clamp-3) instead of requiring hover to see content.
- **Selection providers** — Editor provider reads Monaco selection via `codeStore.getActiveSelectionCard()`. Terminal provider reads xterm selection via `getTerminalInstance()` (newly exported from `useThemeSync`). Markdown provider registers from `MarkdownPanel.vue` on mount using the component-local `selectedText` ref.

## Files Changed

- `src/shared/commands.ts` — Added `'Context'` category, 3 command seeds (clear-all, pin-selection, toggle-preview), category/icon mappings
- `src/renderer/src/stores/contextCards.ts` — Added selection provider registry (`register`/`unregister`/`pinCurrentSelection`), `previewExpanded` ref, `togglePreview` action
- `src/renderer/src/stores/code.ts` — Added `getActiveSelectionCard()` action to read Monaco editor selection
- `src/renderer/src/composables/useContextCommands.ts` — New composable wiring command actions and registering editor/terminal selection providers
- `src/renderer/src/composables/useThemeSync.ts` — Exported `getTerminalInstance()` for terminal selection provider
- `src/renderer/src/components/panels/MarkdownPanel.vue` — Registers markdown selection provider on mount
- `src/renderer/src/components/chat/ContextCardChip.vue` — Added `expanded` prop with inline preview rendering (line-clamp-3, disables hover popover)
- `src/renderer/src/components/chat/ContextCardStrip.vue` — Passes `store.previewExpanded` to each chip's `expanded` prop
- `src/renderer/src/App.vue` — Calls `useContextCommands()` on mount

## Test Plan

- [ ] Open command palette (`Ctrl+Shift+P`), search "Clear All" — "Clear All Context Cards" appears under Context category
- [ ] Pin a few context cards, run "Clear All Context Cards" — all cards removed
- [ ] Select text in Monaco editor, run "Pin Current Selection" — card created with editor selection content
- [ ] Select text in terminal, run "Pin Current Selection" — card created with terminal selection content
- [ ] Open a markdown panel, select text, run "Pin Current Selection" — card created with markdown selection
- [ ] Run "Toggle Context Card Preview" — pinned cards expand to show inline preview text
- [ ] Run "Toggle Context Card Preview" again — cards collapse back to chip-only view
- [ ] All three commands appear in fuzzy search (type partial matches like "context", "pin", "preview")

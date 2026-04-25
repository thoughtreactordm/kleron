# Add preview panel commands (start, stop, config, picker, URL)

**Branch:** `m25/wsa-preview-commands`
**Card:** https://www.notion.so/34c735a359b2810ab557c3f6050ca342
**Phase:** M2.5 QoL Polish

## Summary

Register six preview panel commands under a new "Preview" category in the command palette, wired to `usePreviewSessionsStore` and `useBuilderStore`, with two follow-up fixes to ensure panels open automatically when triggered from the palette.

- **Preview commands composable** — New `usePreviewCommands.ts` composable registers six commands: `preview:start`, `preview:stop`, `preview:reload`, `preview:switch-config`, `preview:toggle-picker`, and `preview:focus-url-bar`. Start opens or focuses the preview panel if it isn't visible before creating the session.
- **Preview category in command registry** — Added `'Preview'` to the `CommandCategory` union in `commands.ts` alongside six seed entries with appropriate icons and category assignments.
- **Play/stop toggle button in PreviewPanel toolbar** — Replaced the separate stop button with a single play/stop toggle: shows `i-lucide-play` when no active session exists and `i-lucide-square` (stop) when a session is running.
- **Fix: open editor/markdown panel from palette** — `CommandPalette.vue` was calling `codeStore.openFile()` directly, bypassing `useEditorPanel` and never calling `ensureVisible()`. Now routes through `useFileOpen()` so the EditorPanel or MarkdownPanel opens/focuses automatically.
- **Fix: open preview panel on start command** — `preview:start` checks `isPanelOpen('preview')` and calls `togglePanel` if the panel is absent before starting the session.

## Files Changed

- `src/shared/commands.ts` — Added `'Preview'` category to `CommandCategory` union, six command seeds with icons, category/label mappings
- `src/renderer/src/composables/usePreviewCommands.ts` — New composable wiring all six preview command actions; registered in `App.vue`
- `src/renderer/src/components/panels/PreviewPanel.vue` — Replaced separate stop button with play/stop toggle; added `preview:focus-url-bar` event listener on mount/unmount
- `src/renderer/src/components/CommandPalette.vue` — Replaced direct `codeStore.openFile()` call with `useFileOpen()` to route through panel `ensureVisible()` logic
- `src/renderer/src/App.vue` — Added `usePreviewCommands()` call on mount

## Test Plan

- [ ] Open command palette (`Ctrl+Shift+P`), search "preview" — all six commands appear under the Preview category
- [ ] Run "Start Preview" with preview panel closed — panel opens and dev server session starts
- [ ] Run "Start Preview" with preview panel open — panel focuses and session starts
- [ ] Run "Stop Preview" — running session stops; play button reappears in toolbar
- [ ] Run "Reload Preview" — active WebContentsView reloads
- [ ] Run "Switch Build Config" — cycles to next available config from `preview.configs` settings and restarts session
- [ ] Run "Toggle Picker Mode" — CDP element picker activates; run again to deactivate
- [ ] Run "Focus Preview URL Bar" — cursor focuses the URL input in the preview panel toolbar
- [ ] All six commands appear under "Preview" group label in the palette
- [ ] Open a file from command palette — EditorPanel opens/focuses automatically
- [ ] Open a `.md` file from command palette — MarkdownPanel opens/focuses automatically
- [ ] Play/stop toggle in preview toolbar shows play icon when idle, stop icon when session is active

# Add context card, preview, and drift-feature shortcuts

**Branch:** `m25/wsb-feature-shortcuts`
**Card:** https://www.notion.so/34c735a359b281e5aea1f3ff8e635bc3
**Phase:** M2.5 — QoL Polish / WS-B: Keyboard Shortcuts

## Summary

Adds shortcut bindings for context card operations and preview panel operations, including a chord-based shortcut system for less-frequent actions.

- **Shortcut registry entries** — Added `contextCards.clearAll`, `contextCards.pinSelection`, `preview.reload`, `preview.togglePicker`, and `preview.toggleCapture` to `SHORTCUT_DEFAULTS` with default bindings. All are rebindable via the keyboard shortcuts settings panel.
- **Chord detection state machine** — Built a chord system in the capture-phase keydown listener: the first key (e.g. `Ctrl+K`) enters a pending state, and the second key within 1500ms fires the mapped action. Supports arbitrary chord pairs via `getChordMap()`.
- **Capture-phase wiring** — `contextCards.clearAll`, `contextCards.pinSelection`, and `preview.reload` use capture-phase handling so they work even when Monaco or xterm has focus.
- **Shift+punctuation fix** — `matchesNuxtShortcut` now falls back to `keyFromCode(e.code)` for Shift+punctuation keys (e.g. `Shift+.` produces `>` in `e.key`, breaking the match).
- **Chord recording in settings UI** — The keyboard shortcuts settings panel detects two-step chord captures with visual feedback ("Ctrl+K ...") and stores them as space-separated binding strings.
- **Preview WebContentsView key forwarding** — The preview's `before-input-event` handler now forwards `Ctrl+K`, `Ctrl+Alt+R`, `Ctrl+Shift+.`, and `Ctrl+Shift+Backspace` to the parent renderer, fixing the root cause of shortcuts being swallowed when the preview panel has focus.
- **Chromium conflict avoidance** — Changed `preview.reload` default from `Ctrl+Shift+R` (Chromium hard-refresh) to `Ctrl+Alt+R`.

## Files Changed

- `src/shared/shortcuts.ts` — Added 5 new `ShortcutAction` entries with default bindings
- `src/shared/commands.ts` — Added command IDs for new shortcut actions
- `src/renderer/src/App.vue` — Chord state machine, capture-phase handlers for all new shortcuts, Shift+punctuation fix in `matchesNuxtShortcut`
- `src/renderer/src/components/KeyboardShortcutsSettings.vue` — Chord recording support (two-step capture with visual feedback)
- `src/renderer/src/composables/useAgentCommands.ts` — Pi model cycling action registration (pre-existing, retained)
- `src/main/builder/PreviewSessionManager.ts` — Forward shortcut keys from WebContentsView to renderer

## Test Plan

- [ ] Press `Ctrl+Shift+Backspace` to dismiss all context cards (with cards present)
- [ ] Press `Ctrl+Shift+.` to pin current selection as context card
- [ ] Press `Ctrl+Alt+R` to reload preview (with a preview session active)
- [ ] Press `Ctrl+K` then `Ctrl+P` to toggle picker mode (chord binding)
- [ ] Press `Ctrl+K` then `Ctrl+O` to toggle preview image capture (chord binding)
- [ ] Verify all above shortcuts work when the preview WebContentsView has focus
- [ ] Verify chord bindings timeout correctly (press `Ctrl+K`, wait 2 seconds, press `Ctrl+P` — should NOT fire)
- [ ] Verify no conflicts with existing bindings (command palette, panel navigation, etc.)
- [ ] Open Settings → Keyboard Shortcuts and verify all new shortcuts appear and can be rebound
- [ ] Rebind a chord shortcut to a different chord and verify it works with the new binding

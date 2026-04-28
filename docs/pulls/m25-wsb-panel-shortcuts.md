# Add panel toggle shortcuts

**Branch:** `m25/wsb-panel-shortcuts`
**Card:** https://www.notion.so/34c735a359b2815ba1b7f17f9b733333
**Phase:** M2.5 QoL Polish — WS-B: Keyboard Shortcuts

## Summary

Added keyboard shortcuts to toggle visibility of every non-omnipresent panel, wired existing panel toggles to layoutStore, and added panel/tab cycling shortcuts — all user-rebindable via Settings.

- **Panel toggle shortcuts** — Registered `Ctrl+Shift+{key}` shortcuts for Git (`G`), Markdown (`M`), Editor (`D`), Preview (`V`), and Insights (`I`) panels, each invoking `layoutStore.togglePanel(panelId)`. File Explorer (`Ctrl+B`), Terminal (`` Ctrl+` ``), and Settings (`Ctrl+,`) retained their established conventions per the audit (M25-8).
- **Existing toggles rewired to layoutStore** — The pre-existing File Explorer (`Ctrl+B`) and Terminal (`` Ctrl+` ``) shortcuts were calling the removed `appStore` toggle methods. Rewired both to use `layoutStore.togglePanel()` so all panel toggles flow through the same store.
- **Panel/tab cycling shortcuts** — Added `Ctrl+PageDown` / `Ctrl+PageUp` to cycle tabs within the active panel group, and `Ctrl+Alt+PageDown` / `Ctrl+Alt+PageUp` to move focus between panel groups, using the Dockview API directly.

## Files Changed

- `src/shared/shortcuts.ts` — Added 9 new `ShortcutAction` entries for panel toggles and 4 for panel/tab cycling; added default key bindings
- `src/renderer/src/App.vue` — Registered `defineShortcuts` handlers for all new panel toggle and cycling shortcuts; rewired existing File Explorer and Terminal toggles from appStore to layoutStore
- `src/shared/commands.ts` — Added command registry entries for new panel toggle and cycling actions
- `src/shared/menuSchema.ts` — Added View menu entries for panel toggles and cycling shortcuts
- `src/renderer/src/components/TopMenu.vue` — Wired new View menu items to their command handlers
- `docs/m25/keyboard-shortcuts-audit.md` — Updated audit document with new shortcut entries

## Test Plan

- [ ] Press each panel toggle shortcut (`Ctrl+Shift+G/M/D/V/I/E`, `Ctrl+B`, `` Ctrl+` ``, `Ctrl+,`) — verify the target panel toggles open/closed
- [ ] Verify modifier pattern is consistent: all panel toggles use `Ctrl+Shift+{key}` except established conventions (File Explorer, Terminal, Settings)
- [ ] Open Monaco editor and press each shortcut — verify no conflicts with Monaco keybindings
- [ ] Focus a terminal and press each shortcut — verify no conflicts with xterm key handling
- [ ] Open Settings > Keyboard Shortcuts — verify all panel toggle shortcuts appear and can be rebound
- [ ] Rebind a panel toggle to a custom key — verify the new binding works and the old one stops
- [ ] Press `Ctrl+PageDown` / `Ctrl+PageUp` — verify tab cycling within the active panel group
- [ ] Press `Ctrl+Alt+PageDown` / `Ctrl+Alt+PageUp` — verify focus moves between panel groups

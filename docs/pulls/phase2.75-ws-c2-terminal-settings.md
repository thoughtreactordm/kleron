# WS-C-2: Terminal Settings Panel

**Branch:** `phase2.75/ws-c2-terminal-settings`
**Card:** https://www.notion.so/325735a359b28179a4ecc852d2cf906a
**Phase:** Phase 2.75 — Settings Audit and Improvement

## Summary

Builds the Terminal settings panel in Settings.vue and wires all 8 `terminal.*` settings to active xterm instances and PTY spawn options, so terminal appearance and behavior update immediately at runtime.

- **Terminal settings panel** — Adds a Terminal section to Settings.vue between Editor and Appearance, with three labeled groups: Font (fontFamily, fontSize), Cursor (cursorBlink, cursorStyle), and Behavior (defaultShell, scrollback, copyOnSelect, rightClickPaste). All 8 controls use the same `useSettingsStore` two-way computed pattern established in WS-C-1.
- **xterm runtime wiring** — Adds a `watchEffect` in `TerminalTab.vue` that reactively applies `fontFamily`, `fontSize`, `cursorBlink`, `cursorStyle`, and `scrollback` to `term.options` whenever any setting changes, causing active terminals to update immediately without a restart. Also adds `cursorStyle` and `scrollback` to the Terminal constructor init options (previously missing).
- **`copyOnSelect` event handler** — Registers `term.onSelectionChange` to copy the selected text to the clipboard whenever `terminal.copyOnSelect` is enabled, checked live at selection time.
- **`rightClickPaste` event handler** — Adds a `contextmenu` listener on the terminal container that reads from the clipboard and sends the text as terminal input when `terminal.rightClickPaste` is enabled. Both event handlers are cleaned up on component unmount.
- **`defaultShell` PTY wiring** — Replaces the hardcoded `defaultShell()` platform detection in `terminal.ts` with a `resolveDefaultShell()` function that reads `terminal.defaultShell` from `useSettingsStore`. When set to `'auto'`, falls back to the platform default (PowerShell on Windows, Bash elsewhere); otherwise uses the user's explicit choice for all newly spawned interactive terminals.

## Files Changed

- `src/renderer/src/views/Settings.vue` — Added Terminal nav entry (`i-lucide-terminal`), Terminal section template with Font/Cursor/Behavior groups and 8 controls, `TERMINAL_SHELL_ITEMS` and `TERMINAL_CURSOR_STYLE_ITEMS` constants, and 8 two-way computed refs for all `terminal.*` settings
- `src/renderer/src/components/TerminalTab.vue` — Added `cursorStyle` and `scrollback` to Terminal constructor; added `watchEffect` settings watcher; added `onSelectionChange` handler for copyOnSelect; added `contextmenu` listener for rightClickPaste; added cleanup for all new listeners/watchers in `onUnmounted`
- `src/renderer/src/stores/terminal.ts` — Replaced `defaultShell()` with `resolveDefaultShell()` that reads `terminal.defaultShell` from `useSettingsStore` inside `openTab`

## Test Plan

- [ ] Open Settings → Terminal — verify the section appears in the nav between Editor and Appearance, with Font, Cursor, and Behavior sub-groups
- [ ] Change **Font Family** — verify the terminal font updates immediately in active terminals
- [ ] Change **Font Size** — verify the terminal font size updates immediately in active terminals
- [ ] Toggle **Cursor Blink** off — verify the terminal cursor stops blinking immediately
- [ ] Change **Cursor Style** to "Underline" — verify the terminal cursor changes shape immediately
- [ ] Change **Scrollback** to a different value — open a new terminal; the buffer limit reflects the new value
- [ ] Toggle **Copy on Select** on — select text in the terminal; paste elsewhere to verify it was copied to clipboard
- [ ] Toggle **Right-click Paste** on — copy some text, right-click in the terminal, verify it is pasted as input
- [ ] Set **Default Shell** to "Bash" — open a new terminal; verify it opens a Bash session instead of PowerShell
- [ ] Set **Default Shell** back to "Auto" — open a new terminal; verify it uses the platform default (PowerShell on Windows)
- [ ] Restart the app — verify all 8 terminal settings persist across restarts
- [ ] Verify no regressions: existing xterm theme sync (ANSI palette, background/foreground colors) still applies correctly; terminal focus behavior unchanged

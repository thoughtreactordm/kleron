# WS-B-2: xterm Theme Derivation + ANSI Palettes

**Branch:** `phase2.75/ws-b2-xterm-theme`
**Card:** https://www.notion.so/325735a359b28135952eec2b354003d3
**Phase:** Phase 2.75 — Settings Audit and Improvement

## Summary

Implements real-time xterm terminal theming derived from Nuxt UI CSS variables, ships four curated ANSI 16-color palette presets, and wires everything into `useThemeSync` so all active terminals update instantly when appearance settings change.

- **`ansiPalettes.ts`** — new shared module defining an `AnsiPalette` interface (16 ANSI color keys) and four named presets: `default` (standard VS Code-style colors), `solarized` (Solarized Dark), `oneDark` (Atom One Dark), and `dracula`. Exported from the `src/shared/settings` barrel so both renderer and any future main-process consumers can import it.
- **xterm theme builder (`buildXtermTheme`)** — exported function that reads resolved CSS variable values from Nuxt UI's runtime palette using a throwaway DOM element (`resolveColorVarToHex` / `resolveColorVarToRgba`), letting Chromium handle the full oklch → RGB conversion chain. Maps `--ui-color-neutral-900` → background, `--ui-color-neutral-100` → foreground, `--ui-color-primary-400` → cursor, and `--ui-color-primary-800` at 50% alpha → selectionBackground. Merges in the selected ANSI preset.
- **Terminal instance registry** — module-level `Map<tabId, Terminal>` in `useThemeSync.ts` with exported `registerTerminal` / `unregisterTerminal` functions. Allows `syncXtermTheme` to push theme changes to all live xterm instances without coupling through the terminal store.
- **`syncXtermTheme` implementation** — replaces the WS-B-1 stub. Reads the current `appearance.terminalAnsiPalette` from the settings store, calls `buildXtermTheme`, and sets `term.options.theme` on every registered instance. Called from the existing `primaryColor` and `neutralColor` watchers (after `nextTick`, so CSS vars are already updated) and from a new dedicated `terminalAnsiPalette` watcher.
- **`TerminalTab.vue` integration** — new terminals initialize with `buildXtermTheme()` in the `Terminal` constructor (replacing the previous hardcoded CSS var strings), register into the theme registry on mount, and unregister on unmount. Also correctly switches `fontSize`/`fontFamily`/`cursorBlink` to read from `terminal.*` settings keys instead of `editor.*`.
- **Settings UX** — Settings panel redesigned to match Version Control: no longer obscures the topbar (mode tabs remain visible), replaced the topbar back-arrow with an in-panel close button (X) in a dedicated header row. The settings gear in the topbar now shows a `soft` (active) variant when on `/settings`, consistent with how the git-branch button behaves on `/version-control`.

## Files Changed

- `src/shared/settings/ansiPalettes.ts` — new file: `AnsiPalette` interface and four named presets
- `src/shared/settings/index.ts` — adds `ANSI_PALETTES` and `AnsiPalette` to the barrel export
- `src/renderer/src/composables/useThemeSync.ts` — adds terminal registry, `buildXtermTheme`, `resolveColorVarToRgba`, implements `syncXtermTheme`, adds `terminalAnsiPalette` watcher; removes `syncXtermTheme` stub
- `src/renderer/src/components/TerminalTab.vue` — imports `buildXtermTheme`, `registerTerminal`, `unregisterTerminal`; applies derived theme on mount; registers/unregisters with the registry; corrects settings keys to `terminal.*`
- `src/renderer/src/components/TopMenu.vue` — removes `/settings` route exceptions from mode-tab visibility; replaces back-arrow/v-else with always-visible standard buttons; settings gear gains active `soft` variant on `/settings`
- `src/renderer/src/views/Settings.vue` — restructured to `flex-col` with an in-panel header (title + X close button); adds `useRouter` import; removes redundant sidebar "Settings" label

## Test Plan

- [ ] Change `appearance.primaryColor` — confirm all active terminal instances update their cursor color and selection highlight color immediately
- [ ] Change `appearance.neutralColor` — confirm all active terminal instances update their background and foreground colors immediately
- [ ] Switch `appearance.terminalAnsiPalette` between `default`, `solarized`, `oneDark`, and `dracula` — confirm the 16 ANSI colors change visibly in all active terminals (run `ls --color` or similar to see colorized output)
- [ ] Open a new terminal after changing theme/palette — confirm it inherits the current theme on creation, not the default colors
- [ ] Close a terminal tab — confirm it is removed from the registry (no errors on subsequent theme changes)
- [ ] Inspect oklch color conversion: set a non-default neutral color and confirm terminal background renders as a valid hex color (no black boxes or rendering errors)
- [ ] Open Settings — confirm the topbar mode tabs (SPEC / CHAT / CODE / REVIEW) remain visible; confirm the in-panel header shows "Settings" with an X close button
- [ ] Click the X button in the Settings panel header — confirm navigation returns to the previous view
- [ ] Verify the settings gear icon in the topbar shows a soft/active variant when on the Settings route
- [ ] Press `Ctrl+,` from any view — confirm Settings opens; press again — confirm it closes

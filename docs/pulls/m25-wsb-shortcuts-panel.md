# Update shortcuts panel and verify command palette shows bindings

**Branch:** `m25/wsb-shortcuts-panel`
**Card:** https://www.notion.so/34c735a359b281859131d734f2a72baf
**Phase:** M2.5 — QoL Polish / WS-B: Keyboard Shortcuts

## Summary

Wires all shortcut bindings into the command palette with reactive live updates, and fixes the `kbds` display format so key combos render correctly as individual key badges.

- **`COMMAND_SHORTCUT_MAP`** — Added an explicit map from colon-namespace command IDs (e.g. `view:explorer`, `layout:preset-planning`) to dot-namespace `ShortcutAction` keys (e.g. `fileExplorer.toggle`, `preset.planning`). Without this bridge, `resolve(cmd.id as any)` silently returned `undefined` for every command that has a shortcut.
- **Reactive shortcut resolution** — Replaced the one-shot init loop in `useCommandRegistry` with a `watchEffect` inside a detached `effectScope(true)`. The effect reads `settingsStore._data.shortcuts` via `useShortcuts().resolve()`, so Vue automatically reruns it when the user saves a rebinding — no manual `refreshShortcuts()` call required.
- **`kbds` display format fix** — `[cmd.shortcut]` was passing the raw internal string (`ctrl_shift_p`) as a single badge to Nuxt UI. The new `bindingToKbds` helper splits standard bindings into individual key names (`['ctrl', 'shift', 'p']`) and formats chord bindings as one human-readable segment per chord part.

## Files Changed

- `src/shared/commands.ts` — Added `COMMAND_SHORTCUT_MAP` (15 entries: panel toggles, layout presets, context card actions, preview actions)
- `src/renderer/src/composables/useCommandRegistry.ts` — Reactive shortcut resolution via `watchEffect` + `effectScope`; `registerCommand` now also resolves shortcuts for dynamically-added commands
- `src/renderer/src/components/CommandPalette.vue` — Added `bindingToKbds` helper; updated both `kbds` usages to call it

## Test Plan

- [ ] Open the command palette and verify shortcut hints appear next to all panel-toggle commands (Explorer, Terminal, Timeline, Git, Markdown, Editor)
- [ ] Open the command palette and verify shortcut hints appear next to layout preset commands (Planning, Building, Debugging, Review)
- [ ] Open the command palette and verify shortcut hints appear next to context card and preview commands
- [ ] Verify key combos render as individual key badges (e.g. `Ctrl` `Shift` `E`), not a single raw string
- [ ] Open Settings → Keyboard Shortcuts, rebind a shortcut, then reopen the command palette and verify the hint reflects the new binding (dynamic update)
- [ ] Verify the shortcuts settings panel still lists all bindings (panel toggles, presets, context, preview) and each is rebindable
- [ ] Verify no visual regressions in the command palette UI (layout, spacing, existing items unaffected)

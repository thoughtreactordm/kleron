# Add preset switching shortcuts

**Branch:** `m25/wsb-preset-shortcuts`
**Card:** https://www.notion.so/34c735a359b281b8bae4e87c8e21bb03
**Phase:** M2.5 QoL Polish — WS-B: Keyboard Shortcuts

## Summary

Added keyboard shortcuts to switch between the 4 layout presets (Planning, Building, Debugging, Review) using `Ctrl+Alt+1-4`, all user-rebindable via Settings.

- **Preset switching shortcuts** — Registered `Ctrl+Alt+{1-4}` shortcuts for Planning, Building, Debugging, and Review presets. Each invokes `layoutStore.applyPreset()` to instantly reconfigure the panel layout. The `Ctrl+Alt` modifier group is distinct from panel toggles (`Ctrl+Shift`) and Monaco tab switching (`Ctrl+{number}`).
- **Shortcut registry entries** — Added 4 new `ShortcutAction` entries (`preset.planning` through `preset.review`) with default bindings in `DEFAULT_SHORTCUTS`. The existing Settings UI auto-discovers them with labels like "Preset: Planning".

## Files Changed

- `src/shared/shortcuts.ts` — Added 4 new `ShortcutAction` entries for preset switching; added default key bindings (`ctrl_alt_1` through `ctrl_alt_4`)
- `src/renderer/src/App.vue` — Registered `defineShortcuts` handlers for all 4 preset shortcuts, each calling `layoutStore.applyPreset()`

## Test Plan

- [ ] Press `Ctrl+Alt+1` — verify layout switches to Planning preset
- [ ] Press `Ctrl+Alt+2` — verify layout switches to Building preset
- [ ] Press `Ctrl+Alt+3` — verify layout switches to Debugging preset
- [ ] Press `Ctrl+Alt+4` — verify layout switches to Review preset
- [ ] Verify modifier pattern is distinct from panel toggles (`Ctrl+Shift+*`) and Monaco (`Ctrl+1/2/3`)
- [ ] Open Monaco editor and press each preset shortcut — verify no conflicts
- [ ] Focus a terminal and press each preset shortcut — verify no conflicts
- [ ] Open Settings > Keyboard Shortcuts — verify all 4 preset shortcuts appear and can be rebound
- [ ] Rebind a preset shortcut to a custom key — verify the new binding works and the old one stops
- [ ] Verify preset switch is instantaneous — layout updates immediately with no delay

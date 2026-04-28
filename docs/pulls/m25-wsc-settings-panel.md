# Convert Settings from route to dockable panel

**Branch:** `m25/wsc-settings-panel`
**Card:** https://www.notion.so/34c735a359b2819f9d75d30a44ab8062
**Phase:** M2.5 — QoL Polish | WS-C: Settings Panel

## Summary

Migrates the Settings view from a Vue Router route to a dockable panel in the Dockview panel system, making it behave like every other panel (dockable, tabbable, rearrangeable).

- **SettingsPanel.vue** — New thin wrapper component using `DockviewProviders` around the existing `Settings.vue`, following the same pattern as ChatPanel/TerminalPanel.
- **Panel registration** — Added `settings` to `PANEL_METADATA` (singleton, right slot), registered component in `panelRegistry.ts` and `PanelHost.vue`.
- **Route removal** — Removed `/settings` route from Vue Router; stale URLs fall through to `/welcome` via the existing catch-all redirect.
- **Navigation rewiring** — Header menu button, View dropdown entry, and Ctrl+, shortcut all now call `toggleDockviewPanel('settings')` instead of pushing to `/settings`. View dropdown shows a check icon when Settings panel is open.
- **Close button fix** — Settings.vue close button updated from `router.back()` to `layoutStore.togglePanel('settings')`.
- **Command palette** — `view:settings` command category changed from `General` to `Panels`, so it auto-registers via `usePanelCommands` like all other panels.
- **App.vue cleanup** — Removed `route.path !== '/settings'` conditional that hid the panel host on the settings route; removed unused `useRoute` import.

## Files Changed

- `src/renderer/src/components/panels/SettingsPanel.vue` — new panel wrapper component
- `src/shared/panels.ts` — added `settings` entry to `PANEL_METADATA`
- `src/renderer/src/panelRegistry.ts` — registered SettingsPanel component
- `src/renderer/src/components/layout/PanelHost.vue` — registered `settingsPanel` for Dockview resolution
- `src/renderer/src/views/Settings.vue` — close button uses `layoutStore.togglePanel` instead of `router.back()`
- `src/renderer/src/App.vue` — removed route-based panel host visibility condition and unused import
- `src/renderer/src/router.ts` — removed `/settings` route definition
- `src/renderer/src/components/TopMenu.vue` — rewired settings button, action handler, shortcut, and View menu to use panel toggle
- `src/shared/commands.ts` — changed `view:settings` category from `General` to `Panels`

## Test Plan

- [ ] Open Settings via command palette "Settings" entry — panel opens in dockable area
- [ ] Open Settings via Ctrl+, shortcut — same panel opens
- [ ] Open Settings via View dropdown menu — same panel opens, check icon shown
- [ ] Drag Settings panel to different dock positions (left, right, bottom) — works like other panels
- [ ] Tab Settings panel with another panel — tabs correctly
- [ ] Close Settings panel via its close button — panel closes
- [ ] Navigate to `/settings` URL directly — redirects to `/welcome`, no crash
- [ ] Verify all settings groups render (General, Appearance, Editor, Terminal, Keyboard Shortcuts)
- [ ] Change a setting value — persists correctly
- [ ] Verify Settings panel is NOT included in layout presets by default

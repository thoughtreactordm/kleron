# Create layout store with preset definitions and persistence

**Branch:** `m1/wsb-layout-store`
**Card:** https://www.notion.so/344735a359b28108a2f7fc0c2d67c9c5
**Phase:** M1 — The Pivot (WS-B: Panel Foundation)

## Summary

Adds the Pinia layout store that owns panel slot state and the four built-in layout presets, wiring persistence to the settings service and surfacing the layout keys in the settings schema and UI.

- **Layout store (`stores/layout.ts`)** — `useLayoutStore` manages which panels are open in each slot, the active tab per slot, and collapsed state. `applyPreset()` resets slot state to one of the four built-in presets and persists the choice via `settingsStore.set('layout.activePreset')`. `hydrate()` restores the saved preset on app init. `setPanelOpen()` guards the center slot so Chat cannot be closed.
- **Preset definitions** — `LAYOUT_PRESETS` defines all four named configurations (Planning, Building, Debugging, Review) with correct panel assignments per slot and collapsed flags on the bottom slot for Planning and Review.
- **Settings schema (`shared/settings/schema.ts`)** — Adds `layout.activePreset` (string, default `"Building"`), `layout.customLayouts` (serialized slot snapshots keyed by name), and `layout.rememberPerProject` (boolean, default `true`) to the interface, defaults, metadata, and `SettingsGroup` union.
- **Settings UI (`views/Settings.vue`)** — Adds a "Layout" section with a preset selector (`USelect`) bound to `layout.activePreset` and a "Remember per Project" toggle (`USwitch`) bound to `layout.rememberPerProject`.

## Files Changed

- `src/renderer/src/stores/layout.ts` — New file: `useLayoutStore`, `LAYOUT_PRESETS`, slot/tab/collapse actions
- `src/shared/settings/schema.ts` — Added `layout.*` keys to interface, defaults, metadata, and `SettingsGroup`
- `src/renderer/src/views/Settings.vue` — Added Layout section with preset selector and rememberPerProject toggle

## Test Plan

- [ ] Import `useLayoutStore` from `@renderer/stores/layout` — verify it compiles and the store initialises with `activePreset: 'Building'`
- [ ] Call `applyPreset('Planning')` — verify `slots.left.panels` is `['explorer']`, `slots.right.panels` is `['markdown', 'timeline']`, `slots.bottom.collapsed` is `true`
- [ ] Call `applyPreset('Debugging')` — verify `slots.right.panels` is `['terminal']` and `slots.bottom.panels` is `['timeline']`
- [ ] Call `applyPreset('Review')` — verify `slots.right.panels` is `['git', 'timeline']` and `slots.bottom.collapsed` is `true`
- [ ] Call `setPanelOpen('center', 'chat', false)` — verify Chat remains open (center slot is guarded)
- [ ] Call `setPanelOpen('right', 'git', true)` from Building preset — verify `git` is appended to `slots.right.panels` and becomes the active tab
- [ ] Open Settings → Layout — confirm "Default Preset" select shows Planning / Building / Debugging / Review options
- [ ] Toggle "Remember per Project" switch — confirm `layout.rememberPerProject` updates in settings store
- [ ] Run `npm run build` — must complete without TypeScript or build errors

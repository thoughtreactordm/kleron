# WS-D-1: Shortcut Registry + Renderer Resolution

**Branch:** `phase2.75/ws-d1-shortcut-registry`
**Card:** https://www.notion.so/325735a359b28104902ad9f9171dbe08
**Phase:** Phase 2.75 — Settings Audit and Improvement

## Summary

Creates the shared shortcut registry with all 7 action IDs and their default bindings, adds a resolver composable that merges defaults with user overrides from `settings.shortcuts.*`, and migrates all existing `defineShortcuts` calls in the app to use the registry — eliminating hardcoded key combos from component files and enabling runtime rebinding.

- **Shortcut registry (`src/shared/shortcuts.ts`)** — Defines the `ShortcutAction` union type covering all 7 action IDs (`terminal.toggle`, `fileExplorer.toggle`, `fileExplorer.toggleAlt`, `project.open`, `project.openAlt`, `settings.toggle`, `versionControl.close`) and the `SHORTCUT_DEFAULTS` map from action ID to Nuxt UI key format string (e.g. `ctrl_b`). Shared between main, preload, and renderer.
- **`useShortcuts()` composable** — Returns a `resolve(action)` function that reads `settings.shortcuts.*` overrides from the Pinia store and merges them with `SHORTCUT_DEFAULTS`. Empty string override means explicitly unbound. Because the function reads from the reactive settings store, wrapping it in `computed()` and passing the result to `defineShortcuts` gives full runtime reactivity — shortcuts update without an app restart when the user changes `settings.shortcuts` entries.
- **Migration of `App.vue`** — Replaces the 5 hardcoded key strings (`ctrl_\``, `ctrl_b`, `ctrl_shift_e`, `ctrl_o`, `ctrl_shift_n`) with a `computed(() => resolve(action))` block. Unbound actions (empty string) are excluded from the map so `defineShortcuts` never sees an invalid key.
- **Migration of `TopMenu.vue`** — Replaces `ctrl_,` hardcode with `resolve('settings.toggle')` in the same computed pattern.
- **Migration of `VersionControl.vue`** — Replaces `escape` hardcode with `resolve('versionControl.close')` in the same computed pattern.

## Files Changed

- `src/shared/shortcuts.ts` — New file: `ShortcutAction` union type and `SHORTCUT_DEFAULTS` map
- `src/renderer/src/composables/useShortcuts.ts` — New file: `useShortcuts()` composable with settings-aware `resolve` function
- `src/renderer/src/App.vue` — Migrated 5 shortcuts to registry; added `useShortcuts` import
- `src/renderer/src/components/TopMenu.vue` — Migrated 1 shortcut to registry; added `useShortcuts` import
- `src/renderer/src/views/VersionControl.vue` — Migrated 1 shortcut to registry; added `useShortcuts` import

## Test Plan

- [ ] Launch the app — verify all existing keyboard shortcuts still work identically: `Ctrl+\`` (terminal toggle), `Ctrl+B` (file explorer), `Ctrl+Shift+E` (file explorer alt), `Ctrl+O` (open project), `Ctrl+Shift+N` (open project alt), `Ctrl+,` (settings), `Escape` (close version control)
- [ ] Confirm no hardcoded key combos remain: grep the component files for literal shortcut strings like `ctrl_b`, `ctrl_o`, `ctrl_,`, `escape` — none should appear in `App.vue`, `TopMenu.vue`, or `VersionControl.vue`
- [ ] Manually add a `shortcuts` override to `settings.json` (e.g. `"terminal.toggle": "ctrl_shift_t"`) — verify the terminal toggles on `Ctrl+Shift+T` without an app restart
- [ ] Set `"fileExplorer.toggle": ""` in `settings.json` (empty string) — verify `Ctrl+B` no longer toggles the file explorer
- [ ] Restore original overrides — verify shortcuts revert to their defaults at runtime
- [ ] Verify `ShortcutAction` type covers all registered actions: attempting to pass an unknown string to `resolve()` should produce a TypeScript error

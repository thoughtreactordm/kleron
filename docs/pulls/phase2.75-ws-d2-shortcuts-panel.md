# WS-D-2: Keyboard Shortcuts Settings Panel

**Branch:** `phase2.75/ws-d2-shortcuts-panel`
**Card:** https://www.notion.so/325735a359b2815c9d89c6671bc7268d
**Phase:** Phase 2.75 — Settings Audit and Improvement

## Summary

Builds the Keyboard Shortcuts section of the Settings view with a searchable table of all registered shortcuts, inline rebind mode, conflict detection, and per-override reset.

- **`KeyboardShortcutsSettings.vue` (new component)** — Renders a full-width searchable table of all 7 registered shortcuts. Labels are auto-derived from action IDs (`fileExplorer.toggleAlt` → "File Explorer: Toggle Alt"). Each binding cell is a clickable button that enters recording mode; the component attaches a capture-phase `keydown` listener on `document` with `stopImmediatePropagation` to prevent other shortcuts from firing while recording. Escape cancels without saving. On capture, all resolved bindings are checked for conflicts; if one is found, a `UModal` prompts the user to override both or cancel. Confirmed overrides are written to `settings.shortcuts` via the Pinia settings store. A Reset button (visible only for overridden rows) removes the override key so the default binding is restored.
- **`Settings.vue` (updated)** — Adds a `v-else-if="activeSection === 'shortcuts'"` block that renders `<KeyboardShortcutsSettings />`, wiring the new component into the existing nav structure. Imports the component.

## Files Changed

- `src/renderer/src/components/KeyboardShortcutsSettings.vue` — new component implementing the full shortcuts panel
- `src/renderer/src/views/Settings.vue` — import and mount `KeyboardShortcutsSettings` under the shortcuts nav section

## Test Plan

- [ ] Navigate to Settings → Keyboard Shortcuts — all 7 registered shortcuts appear in the table with correct current bindings
- [ ] Type in the search field — table filters by action name (e.g. "terminal") and by binding string (e.g. "ctrl")
- [ ] Click a binding cell — it enters recording mode and shows "Press key combination..."
- [ ] Press a key combination while recording — the binding updates and persists across app restarts
- [ ] Press Escape while recording — recording cancels and the binding is unchanged
- [ ] Record a binding that conflicts with an existing action — a modal appears naming the conflicting action
- [ ] Confirm the override in the modal — the new action gets the binding and the conflicting action is unbound
- [ ] Cancel the conflict modal — neither binding changes
- [ ] Reset button appears on an overridden shortcut — clicking it reverts to the default binding and the button disappears

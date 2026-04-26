# Audit shortcut bindings and remove dead shortcuts

**Branch:** `m25/wsb-audit-shortcuts`
**Card:** https://www.notion.so/34c735a359b28127807cc1c79629950a
**Phase:** M2.5 QoL Polish — WS-B: Keyboard Shortcuts

## Summary

Systematic audit of all registered keyboard shortcuts — cataloged every binding, confirmed no dead shortcuts remain from removed views or builder pipeline, registered F1 as a customizable shortcut, and documented modifier key conventions for subsequent WS-B cards.

- **Shortcut audit & catalog** — Audited all 13 registry shortcuts and 12 component-local handlers. No dead shortcuts found — bindings for removed views (code, review, build) and builder pipeline were already cleaned up during the M1 pivot.
- **F1 registered in shortcut system** — Added `commandPalette.f1` to `ShortcutAction` type and `SHORTCUT_DEFAULTS`, replaced hardcoded `e.key === 'F1'` check in `App.vue` with registry-based `resolve()` + `matchesNuxtShortcut()` so F1 is now user-customizable.
- **Stale comments removed** — Removed outdated "placeholder — WS-D will flesh out action IDs" comment from settings schema and stale `Build.vue` reference from `PreviewSessionManager.ts`.
- **Modifier key conventions documented** — Created `docs/m25/keyboard-shortcuts-audit.md` with full shortcut catalog, modifier convention table, and guidelines for choosing bindings in future WS-B cards.

## Files Changed

- `docs/m25/keyboard-shortcuts-audit.md` — New audit document: full shortcut catalog, modifier conventions, architecture notes
- `src/shared/shortcuts.ts` — Added `commandPalette.f1` action and default binding
- `src/renderer/src/App.vue` — Replaced hardcoded F1 handler with registry-based shortcut resolution
- `src/shared/settings/schema.ts` — Removed stale placeholder comment
- `src/main/builder/PreviewSessionManager.ts` — Removed stale `Build.vue` reference in comment

## Test Plan

- [ ] Verify all shortcuts are cataloged with key combo, action, and live/dead status in `docs/m25/keyboard-shortcuts-audit.md`
- [ ] Confirm no dead shortcuts exist for removed views (code, review, build)
- [ ] Confirm no dead shortcuts exist for builder pipeline features
- [ ] Verify modifier key convention is documented (e.g., `Cmd+Shift` = panels, `Cmd+Alt` = presets)
- [ ] Verify no shortcut references a non-existent action or store method
- [ ] Verify no key conflicts between remaining shortcuts
- [ ] Press F1 — confirm command palette opens
- [ ] Open Settings > Keyboard Shortcuts — confirm F1 binding appears and can be rebound

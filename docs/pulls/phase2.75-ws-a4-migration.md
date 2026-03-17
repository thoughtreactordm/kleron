# WS-A-4: First-Launch Migration

**Branch:** `phase2.75/ws-a4-migration`
**Card:** https://www.notion.so/325735a359b281c18160f66447693384
**Phase:** Phase 2.75 — Settings Audit and Improvement

## Summary

Completes the one-time migration from legacy `electron-store` settings keys to the new `settings.json` file format on first launch after the Phase 2.75 upgrade.

- **Migration gate** — `migrateFromStore()` exits immediately if `settings.json` already exists, ensuring migration only ever runs once. On subsequent launches the file is present and the function is a no-op.
- **Key mapping** — reads five legacy `electron-store` keys (`settings.reopenLastProject`, `settings.skipDeleteConfirm`, `settings.editor.fontFamily`, `settings.editor.fontSize`, `settings.editor.theme`) and writes them to the new flat-key schema (`startup.reopenLastProject`, `general.skipDeleteConfirm`, `editor.fontFamily`, `editor.fontSize`, `editor.theme`) via a typed `KEY_MAP` array.
- **Non-default filtering** — values matching `SETTINGS_DEFAULTS` are not written to `settings.json`, preserving the overrides-only contract of the new settings file. Only genuinely customized values land in the file.
- **Cleanup** — all found `settings.*` keys are tracked in `keysToClean` and removed from electron-store via `storeDelete` after migration, regardless of whether the value was written to `settings.json`. `activeProject` and `recentProjects` are never referenced and remain untouched.
- **Console logging** — every migration step (scan start, per-key skip/migrate/validation failure, completion summary, each key deletion) is logged to console for debugging.
- **Caller wiring** — `index.ts` now passes a `storeDelete` callback alongside `storeGet` so the service can perform cleanup without taking a direct dependency on the electron-store module.

## Files Changed

- `src/main/services/SettingsService.ts` — updated `migrateFromStore()` signature to accept `storeDelete`; added console logging, non-default comparison against `SETTINGS_DEFAULTS`, and cleanup loop
- `src/main/index.ts` — updated `migrateFromStore()` call to pass `(key) => store.delete(key as never)` as the second argument

## Test Plan

- [ ] Fresh install (no existing `settings.json`, no prior electron-store data): confirm migration logs "no non-default settings found", `settings.json` is created as `{}` by `load()`, and no electron-store keys are deleted
- [ ] Upgrade from Phase 2.5 with customized settings (e.g. `editor.fontSize = 18`, `editor.theme = "monokai"`): confirm `settings.json` is written with `{ "editor.fontSize": 18, "editor.theme": "monokai" }` and default-value keys are absent
- [ ] After migration, confirm old `settings.*` keys are removed from the electron-store file (open `%APPDATA%/allurbase/allurbase-config.json` and verify no `settings` key)
- [ ] Confirm `activeProject` and `recentProjects` remain intact in electron-store after migration
- [ ] Relaunch the app after migration: confirm migration does not run again (no migration log output on second launch)
- [ ] Confirm all migration activity (key-by-key decisions, completion, cleanup) is visible in the Electron main-process console output during the first launch

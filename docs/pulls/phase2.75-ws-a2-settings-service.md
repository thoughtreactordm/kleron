# WS-A-2: SettingsService + IPC Bridge

**Branch:** `phase2.75/ws-a2-settings-service`
**Card:** https://www.notion.so/325735a359b281cfb52bc1eb5088a353
**Phase:** Phase 2.75 — Settings Audit and Improvement

## Summary

Main-process settings backend — reads/writes `settings.json`, validates values against the shared schema, watches the file for external edits, and exposes all operations to the renderer over typed IPC channels.

- **SettingsService class** — EventEmitter-based service with `load()`, `get(key)`, `getAll()`, `set(key, value)`, `reset(key)`, `watchFile()`, `openInEditor()`, and `onChange(cb)`. `load()` reads `%APPDATA%/allurbase/settings.json`, strips JSONC comments, and merges with `SETTINGS_DEFAULTS` so missing keys always return their defaults. `set()` validates type, enum membership, and numeric min/max constraints from `SETTINGS_METADATA` before writing. `watchFile()` uses `fs.watch` with a 100ms debounce to detect external edits and broadcast the updated settings object.
- **First-launch migration** — `migrateFromStore()` reads legacy `electron-store` settings keys (`settings.reopenLastProject`, `settings.editor.*`, etc.) and writes them to `settings.json` on first launch, so existing user preferences are preserved after the upgrade.
- **IPC handlers** — `settingsHandlers.ts` registers six channels: `settings:get`, `settings:getAll`, `settings:set`, `settings:reset`, and `settings:openFile` as invoke handlers; `settings:changed` and `settings:openFile` as push events forwarded from the service's event emitter to the active renderer window.
- **Preload bridge** — all channels exposed via `contextBridge` on `window.api`, with full TypeScript types added to `index.d.ts`. Existing `storeGet`/`storeSet` channels for `activeProject`/`recentProjects` are untouched.
- **Main process wiring** — `SettingsService` is initialized (migrate → load → watchFile) before window creation in `app.whenReady()`; `stopWatching()` is called on `before-quit` to clean up the file watcher.

## Files Changed

- `src/main/services/SettingsService.ts` — new; SettingsService class with full CRUD, file watching, JSONC parsing, validation, migration, and EventEmitter-based change events
- `src/main/ipc/settingsHandlers.ts` — new; IPC handler registration for all six settings channels; bridges service events to renderer push events
- `src/main/index.ts` — imports and initializes SettingsService + registers handlers before `createWindow()`; stops watcher on `before-quit`
- `src/preload/index.ts` — exposes `settingsGet`, `settingsGetAll`, `settingsSet`, `settingsReset`, `settingsOpenFile`, `onSettingsChanged`, `onSettingsOpenFile` via contextBridge
- `src/preload/index.d.ts` — adds TypeScript types for all seven new `window.api` settings members

## Test Plan

- [ ] On first launch (no existing `settings.json`), verify file is created at `%APPDATA%/allurbase/settings.json` containing `{}`
- [ ] Call `settings:getAll()` — confirm it returns an object with all default values (e.g. `editor.fontSize: 14`, `appearance.primaryColor: "amber"`)
- [ ] Call `settings:set('editor.fontSize', 16)` — confirm `settings.json` is updated on disk and `settings:changed` fires with the new full settings object
- [ ] Call `settings:reset('editor.fontSize')` — confirm key is removed from `settings.json` and `settings:getAll()` returns the default (`14`)
- [ ] Call `settings:set('editor.fontSize', 50)` — confirm the call throws/rejects (max is 32) and `settings.json` is not written
- [ ] Manually edit `settings.json` in an external editor — confirm the app detects the change within ~150ms and `settings:changed` fires with the updated values
- [ ] Verify `storeGet`/`storeSet` for `activeProject` and `recentProjects` still function correctly (no regression)
- [ ] Confirm all seven settings channels are present and correctly typed on `window.api` in the renderer DevTools console

# WS-F-1: Edit Settings as JSON

**Branch:** `phase2.75/ws-f1-edit-json`
**Card:** https://www.notion.so/325735a359b281daa513c584fe4754ce
**Phase:** Phase 2.75 — Settings Audit and Improvement

## Summary

Adds an "Edit as JSON" button to the Settings view that opens `settings.json` in a Monaco editor tab with schema-aware autocomplete, and wires a dedicated save path so edits persist and sync back to the Settings UI panels in real time.

- **JSON Schema registration (`monaco.ts`, `main.ts`)** — Auto-generates a JSON Schema from `SETTINGS_METADATA` (types, enums, min/max, descriptions) and registers it with Monaco's JSON language service scoped to `**/allurbase/settings.json`. Provides autocomplete for all setting keys, enum validation, hover tooltip descriptions, and squiggly error indicators for invalid JSON. JSONC (comments) is enabled via `allowComments: true`. Called once at app startup.
- **"Edit as JSON" button (`Settings.vue`)** — Adds a file-json icon button to the Settings view header alongside the existing close button. Clicking it invokes `settingsOpenFile()` IPC, which signals the main process to emit the file path and content. An `openSettingsJson()` wrapper function exposes it to the Vue template scope (direct `window.api` access is not allowed in Vue 3 templates).
- **IPC push with file content (`settingsHandlers.ts`, `SettingsService.ts`)** — The `settings:openFile` push event now includes both the file path and the raw file content read by the main process. This bypasses `fsReadFile`'s project-directory guard, which would reject `%APPDATA%` paths.
- **Monaco tab open handler (`App.vue`)** — Subscribes to `onSettingsOpenFile` in `App.vue`. When the push fires, stores the settings file path via `setSettingsFilePath()`, opens the file as a pinned code tab with the received content, and navigates to the Code view.
- **Dedicated save path (`SettingsService.ts`, `settingsHandlers.ts`, `CodeTab.vue`, `stores/settings.ts`)** — Adds `settings:writeFile` IPC channel that writes content directly through `SettingsService.writeFileContent()`, bypassing the project-directory guard. `CodeTab.vue` detects the settings file by comparing `tab.filepath` to the module-level `settingsFilePath` export and routes Ctrl+S saves to the appropriate IPC call. The existing `fs.watch` in `SettingsService` picks up the write and broadcasts `settings:changed`, updating all Settings panels in real time.

## Files Changed

- `src/renderer/src/monaco.ts` — added `registerSettingsJsonSchema()` that generates and registers a JSON Schema from `SETTINGS_METADATA`
- `src/renderer/src/main.ts` — calls `registerSettingsJsonSchema()` at app startup
- `src/renderer/src/views/Settings.vue` — added "Edit as JSON" button in header with `openSettingsJson()` wrapper
- `src/renderer/src/App.vue` — added `onSettingsOpenFile` subscription; calls `setSettingsFilePath`, `codeStore.openFile`, and `router.push('/code')`
- `src/renderer/src/stores/settings.ts` — added `settingsFilePath` module-level export and `setSettingsFilePath()` setter
- `src/renderer/src/components/code/CodeTab.vue` — routes save to `settingsWriteFile` when `tab.filepath === settingsFilePath`
- `src/main/services/SettingsService.ts` — added `writeFileContent(content)` method
- `src/main/ipc/settingsHandlers.ts` — updated `openFile` push to include file content; added `settings:writeFile` IPC handler
- `src/preload/index.ts` — added `settingsWriteFile(content)` IPC bridge
- `src/preload/index.d.ts` — added `settingsWriteFile` type declaration

## Test Plan

- [ ] Navigate to Settings — an "Edit as JSON" button (file-json icon) is visible in the header next to the close button
- [ ] Click "Edit as JSON" — the app navigates to the Code view and opens a `settings.json` tab
- [ ] The settings.json tab shows the current file content (user overrides, or `{}` for a fresh install)
- [ ] In the Monaco editor, type a known setting key (e.g. `"editor.`) — autocomplete suggestions appear for all setting keys
- [ ] Type a key with an enum (e.g. `"editor.wordWrap": `) — valid enum values (`"off"`, `"on"`, `"bounded"`) are suggested
- [ ] Hover over a setting key — a tooltip shows the setting's description
- [ ] Type an invalid value — a squiggly red error indicator appears
- [ ] Edit a setting value and press Ctrl+S — the save succeeds (no error in the console)
- [ ] After saving, navigate back to Settings — the changed setting is reflected in the Settings UI panel
- [ ] Open Settings and click "Edit as JSON" a second time — the existing tab is activated (not duplicated)
- [ ] Comments in settings.json (lines starting with `//` or `/* */`) do not cause parse errors

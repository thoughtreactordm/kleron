# Phase 2 WS2 — electron-store IPC Setup + Store Schema (P2-4)

**Branch:** `phase2/ws2-electron-store` → `main`

## Summary

Extract the inline `electron-store` setup from `src/main/index.ts` into dedicated, typed modules. Introduces `schema.ts` with full TypeScript interfaces (including `EditorSettings` for WS-7), a `store` singleton module, and a `registerStoreHandlers()` function — giving the main process a clean, importable persistence layer that downstream workstreams can depend on.

## Changes

### 1. `src/main/store/schema.ts`

Typed interfaces and default values for the full store shape:

- `RecentProject` — `path`, `name`, `lastOpened` (ISO-8601)
- `EditorSettings` — `fontFamily`, `fontSize`, `theme` (`vs` | `vs-dark` | `hc-black`)
- `AppSettings` — `reopenLastProject`, `editor: EditorSettings`
- `AppStore` — `recentProjects`, `activeProject`, `settings`
- `defaults` export — fully populated default object (unblocks WS-7 editor settings)

### 2. `src/main/store/index.ts`

Exports `store` singleton — `new ElectronStore<AppStore>({ defaults, name: 'allurbase-config' })` — with the ESM default-export shim for bundler compatibility.

### 3. `src/main/ipc/storeHandlers.ts`

`registerStoreHandlers()` — registers `store:get` and `store:set` IPC handlers against the store singleton.

### 4. `src/main/index.ts`

- Removed ~20 lines of inline store schema, instantiation, and IPC handler registration
- Imports `store` and `registerStoreHandlers` from the new modules
- All existing behavior (startup auto-reopen, stale path clearing, `project:reopen` push) preserved unchanged

## Commits

1. **feat(P2-4): extract electron-store schema and IPC handlers into dedicated modules**

## What's not included

- WS-7 editor settings UI (reads `settings.editor` from store — depends on WS-1 Monaco spike)
- Any renderer changes — this PR is main-process only

## Test Plan

- [ ] `npm run dev` starts without errors
- [ ] Open project → quit → relaunch → last project reopens automatically
- [ ] Settings → Startup → disable reopen → relaunch → Welcome screen shown
- [ ] `store:get('settings')` returns object including `editor` sub-object with font/theme defaults
- [ ] `store:set` / `store:get` round-trip persists across restarts

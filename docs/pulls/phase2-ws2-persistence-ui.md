# Phase 2 WS2 — Persistence UI

**Branch:** `phase2/ws2-persistence-ui` → `main`

## Summary

Add persistence for recent projects and user preferences via `electron-store`. Users see recent projects on the Welcome screen and in File → Open Recent; the last-opened project reopens automatically on startup when enabled in Settings. Stale paths (missing/deleted folders) are surfaced with `UAlert` and removed from the list.

## Changes

### 1. Main process — electron-store + IPC

- Added `electron-store` with schema: `recentProjects`, `activeProject`, `settings.reopenLastProject`
- IPC handlers: `store:get` and `store:set` for renderer access
- **Startup flow**: reads `activeProject` and `settings.reopenLastProject`; if both valid, restores `currentProjectPath` and file watcher, then sends `project:reopen` to renderer once the window has loaded
- Invalid/stale paths: cleared from store when `fs.existsSync` fails on reopen

### 2. Preload — store + project:reopen API

- `storeGet(key)` and `storeSet(key, value)` via IPC
- `onProjectReopen(callback)` — subscribes to `project:reopen` push from main

### 3. App store

- `openProject`: writes `activeProject` and appends/updates `recentProjects` (up to 10, most recent first)
- `closeProject`: clears `activeProject`

### 4. Welcome view

- Loads `recentProjects` from store on mount
- Renders recent projects as clickable list; opens project via `store.openProject`
- On open failure (stale path): shows `UAlert`, removes path from local list and store

### 5. TopMenu — File → Open Recent

- `UDropdownMenu` with File/Edit/View/Go menus
- File → Open Recent: dynamic children from `storeGet('recentProjects')`; "No recent projects" when empty
- Keyboard shortcuts: Ctrl+O, Ctrl+Shift+N, Ctrl+,, Ctrl+`

### 6. Settings — Startup section

- `UNavigationMenu` for sections (Startup, General, Appearance, Agents, MCP, Shortcuts)
- Startup: "Reopen last project on startup" toggle; reads/writes `settings.reopenLastProject` via store IPC
- Other sections: placeholder for future updates

### 7. App.vue

- Subscribes to `onProjectReopen` on mount; calls `store.openProject` and navigates to `/` when main sends reopen event

### 8. Types

- `RecentProject` extends `Project` with `lastOpened: string` (ISO 8601)

## Commits

1. **feat(P2-5): Recent projects UI, startup auto-reopen, Settings toggle** — Full implementation

## What's not included

- General, Appearance, Agents, MCP, Shortcuts settings — placeholders only
- Per-project settings or workspace state

## Test Plan

- [ ] `npm run dev` starts without errors
- [ ] Open project → close app → reopen app → last project reopens automatically (Settings default: on)
- [ ] Settings → Startup → disable "Reopen last project" → close app → reopen → Welcome screen, no auto-reopen
- [ ] Welcome: recent projects list shows up to 10 entries; click opens project
- [ ] File → Open Recent: same list; "No recent projects" when empty
- [ ] Delete a project folder from disk → try to open from recent → UAlert shown, path removed from recent list
- [ ] Close project → recent list unchanged; next open adds/refreshes entry

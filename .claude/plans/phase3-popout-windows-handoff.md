# Phase 3 — Pop-Out Panel Windows

## Goal

Promote any dockable panel to its own native Electron BrowserWindow. User drags a tab out of the main window (or right-clicks "Pop Out") and gets a real OS window they can move to a second monitor, Alt-Tab to, etc. Dragging it back docks it again.

## Prior Art (Phases 1-2 done)

- Dockview upgraded to v6.6.1
- Smart panel placement via `resolvePosition()` — panels never land in chat group
- Edge groups with pin/unpin/auto-hide
- Panel constraints via `group.api.setConstraints()`
- Size lock toggle in PanelActions toolbar
- Tab context menus via UContextMenu in PanelTab.vue

## Architecture Overview

### Why Not Dockview's Native Popout?

Dockview v6 ships `addPopoutGroup()` which internally calls `window.open()` to create a browser popup. This **does not work in Electron** because:

1. Electron's `window.open()` creates a limited child webContents, not a proper BrowserWindow
2. No preload script injection — the popup has no IPC bridge
3. No native window controls, taskbar icon, or OS-level window management
4. `setWindowOpenHandler` in WindowManager.ts currently denies all new windows

### Chosen Approach: Electron-Native BrowserWindow

Instead of Dockview's popout, we:

1. **Intercept the pop-out gesture** in the renderer (context menu or drag-out detection)
2. **Request a new BrowserWindow** from the main process via IPC
3. **Load the same renderer app** in the new window with a query param (`?popout=panelId`)
4. **Mount only the target panel** in the popout window (minimal Dockview instance or raw Vue mount)
5. **Sync state** between windows via IPC (bidirectional)

## Detailed Design

### 1. Window Lifecycle (Main Process)

**New file: `src/main/window/PopoutWindowManager.ts`**

```
PopoutWindowManager
  - popoutWindows: Map<panelId, BrowserWindow>
  - createPopout(panelId, bounds): BrowserWindow
  - closePopout(panelId): void
  - getPopout(panelId): BrowserWindow | undefined
  - closeAll(): void
```

Each popout BrowserWindow:
- Uses the **same preload script** (`src/preload/index.ts`) — same IPC surface
- Loads the same renderer URL with `?popout={panelId}` query param
- `webPreferences`: sandbox=true, contextIsolation=true, nodeIntegration=false (match main)
- Remembers position/size for that panel type (persist to settings)
- On close: sends `popout:closed` IPC to main window renderer, which re-docks the panel

**IPC channels to add:**
- `popout:create` — renderer requests popout (panelId, desired bounds)
- `popout:created` — main confirms (windowId, panelId)
- `popout:close` — either side requests close
- `popout:closed` — main notifies renderer the window is gone
- `popout:sync` — bidirectional state sync (see section 4)

### 2. Renderer Entry Point Branching

**In `src/renderer/src/main.ts` or `App.vue`:**

```ts
const params = new URLSearchParams(window.location.search)
const popoutPanelId = params.get('popout')

if (popoutPanelId) {
  // Minimal mount: just the panel component, no Dockview, no header bar
  mountPopoutShell(popoutPanelId)
} else {
  // Normal full app mount
  mountApp()
}
```

The popout shell:
- Mounts a `PopoutShell.vue` wrapper containing just the panel component
- Provides the same Pinia stores (they initialize fresh — state sync via IPC)
- Sets up Monaco environment if the panel needs it
- No Dockview, no header bar, no sidebar — just the panel + a minimal title bar

### 3. Panel-Specific Concerns

| Panel | Popout Complexity | Notes |
|-------|------------------|-------|
| **EditorPanel** | Medium | Needs Monaco init per window. Workers are blob: URLs (same origin, works). Theme must be defined. Tab state synced via IPC. |
| **TerminalPanel** | Medium | PTY registry is global in main process — same pty ID works from any window. Need to route `terminal:data` events to the correct BrowserWindow (currently only sent to main). |
| **ChatPanel** | Blocked | Singleton, always-visible. Do not allow pop-out. |
| **FileExplorerPanel** | Low | Stateless reads via IPC. File watcher events need multi-window broadcast. |
| **GitPanel** | Low | Stateless reads via IPC. `onGitChanged` events need multi-window broadcast. |
| **MarkdownPanel** | Low | Render-only. Just needs file content. |
| **PreviewPanel** | Hard | WebContentsView is attached to main window's contentView tree. Would need reparenting or recreation in new window. **Defer to later.** |
| **AgentsPanel** | Low | Read-only view of agent runs. Needs store sync. |
| **InsightsPanel** | Low | Render-only data display. |
| **SettingsPanel** | Low | But no real reason to pop out — low priority. |
| **WellbeingPanel** | Low | Timer state from store. |

### 4. IPC Event Routing (Multi-Window)

**Problem:** Several IPC patterns currently send events only to the main window:
- `terminal:data` / `terminal:exit` → `mainWindow.webContents.send()`
- `onGitChanged` → `mainWindow.webContents.send()`
- `onSettingsChanged` → `mainWindow.webContents.send()`
- File watcher events

**Solution:** Route events to the correct window:

```ts
// src/main/services/windowBroadcast.ts
function sendToWindow(panelId: string, channel: string, ...args: any[]) {
  const popout = popoutWindowManager.getPopout(panelId)
  const target = popout ?? mainWindow
  target.webContents.send(channel, ...args)
}

function broadcast(channel: string, ...args: any[]) {
  mainWindow.webContents.send(channel, ...args)
  for (const [, win] of popoutWindowManager.popoutWindows) {
    win.webContents.send(channel, ...args)
  }
}
```

- **Terminal data**: route to the window that owns the terminal panel (1:1)
- **Git/settings/file changes**: broadcast to all windows
- **Chat/agent events**: main window only (chat can't pop out)

### 5. Store Synchronization

Popout windows load fresh Pinia stores. Cross-window sync options:

**Option A — IPC relay (recommended for v1):**
- On state change in any window, send delta via IPC to main process
- Main process relays to other windows
- Each store has a `syncFromRemote(delta)` action that applies without re-triggering sync
- Simple, explicit, debuggable

**Option B — SharedArrayBuffer / BroadcastChannel:**
- Electron supports BroadcastChannel between same-origin windows
- Lower latency but harder to debug
- Consider for v2 if IPC relay has noticeable lag

### 6. Pop-Out Gesture / UX

**Context menu (PanelTab.vue):**
- Add "Pop Out" item to existing tab context menu
- Disabled for chat panel
- Calls `layout.popOutPanel(panelId)`

**Drag-out detection (stretch goal):**
- Detect when a tab is dragged outside the main window bounds
- Convert to pop-out on drop
- Complex: needs Dockview drag event coords + screen bounds math
- **Defer to Phase 3.2**

**Dock-back:**
- Pop-out window title bar has "Dock Back" button (or closing the window re-docks)
- Sends `popout:dock-back` IPC → main window renderer calls `layout.togglePanel(panelId)` to re-add

### 7. Layout Persistence

- `api.toJSON()` won't include popped-out panels (they're not in Dockview)
- Add `poppedOutPanels: Record<string, { bounds: Box }>` to saved layout state
- On app restart: restore popout windows for each entry
- On preset switch: close all popouts, apply preset

## Implementation Phases

### Phase 3.1 — Core Infrastructure
1. `PopoutWindowManager` in main process
2. IPC channels for popout lifecycle
3. Renderer entry point branching (`?popout=`)
4. `PopoutShell.vue` wrapper component
5. Context menu "Pop Out" in PanelTab.vue
6. Close-to-dock-back behavior

### Phase 3.2 — Panel Support (iterative)
1. Simple panels first: MarkdownPanel, InsightsPanel, GitPanel, FileExplorerPanel
2. Terminal: route `terminal:data` to correct window
3. Editor: Monaco init in popout, tab state sync
4. Agents: store sync for agent runs

### Phase 3.3 — Polish
1. Drag-out-to-popout gesture
2. Popout window position/size persistence per panel type
3. Layout preset integration (save/restore popout state)
4. Multi-monitor awareness (remember which monitor)

### Phase 3.4 — Hard Panels (optional)
1. PreviewPanel: WebContentsView reparenting
2. WellbeingPanel timers across windows

## Key Files to Modify

**New files:**
- `src/main/window/PopoutWindowManager.ts`
- `src/main/services/windowBroadcast.ts`
- `src/renderer/src/components/layout/PopoutShell.vue`

**Modified files:**
- `src/main/index.ts` — register popout IPC, init PopoutWindowManager
- `src/main/window/WindowManager.ts` — close popouts on main window close
- `src/preload/index.ts` — add popout IPC methods
- `src/preload/index.d.ts` — types for new methods
- `src/renderer/src/main.ts` — entry point branching
- `src/renderer/src/stores/layout.ts` — `popOutPanel()`, `dockBackPanel()`, persistence
- `src/renderer/src/components/layout/PanelTab.vue` — "Pop Out" context menu item
- `src/renderer/src/components/layout/PanelHost.vue` — popout event handling
- `src/main/ipc/terminalHandlers.ts` — multi-window event routing
- Various IPC handlers — broadcast instead of single-window send

## Risks & Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Monaco worker loading in popout | Editor won't work | Test early; workers use blob: URLs scoped to origin, should work |
| Store sync race conditions | Stale data shown | Use request-response IPC (not fire-and-forget) for mutations; optimistic UI |
| PTY data to wrong window | Terminal output lost | Explicit window ID tracking in pty registry |
| Popout window crash | Main app unaffected | BrowserWindows are isolated; clean up on `closed` event |
| Memory overhead per window | Electron is already heavy | Each popout loads full renderer bundle; consider lazy loading |
| CSS/theme mismatch | Visual inconsistency | Same renderer bundle = same styles; theme sync via settings broadcast |

## Decisions

1. **Window chrome: Frameless + custom controls.** Borderless window with a minimal custom title bar (close + dock-back buttons). Matches the main window's custom titleBarOverlay aesthetic.
2. **Multi-instance: Per-panel decision.** Editor, terminal, and markdown allow multiple popout instances; git, settings, agents, and other singletons allow only one. Mirrors existing Dockview panel behavior.
3. **Floating groups: OS popouts only.** Skip Dockview's in-app floating groups. One clear gesture — pop out = real OS window. Simpler mental model, fewer edge cases.

# Architecture

## Pattern

AllUrBase follows a **three-tier Electron application architecture** with clear separation between system, communication, and UI layers:

- **Main Process (Node/Electron APIs)**: Event-driven; owns file I/O, Git operations, terminal spawning (PTY), settings persistence
- **Preload Bridge (contextBridge)**: IPC gateway; exposes main APIs to renderer via top-level functions only
- **Renderer (Vue 3 SPA)**: Reactive UI layer; uses Pinia for state management, Vue Router for navigation, Nuxt UI for components

The design decouples concerns: main process handles system resources, preload ensures safe communication boundaries, renderer focuses on user interaction and reactive state.

## Process Layers

### Main Process (`src/main/`)

- **Entry**: `src/main/index.ts`
- **Responsibilities**:
  - Window lifecycle (BrowserWindow creation, teardown)
  - File system operations (read, write, watch, directory operations)
  - Git workflow integration (status, diff, stage, commit, log)
  - Terminal spawning and PTY lifecycle management (node-pty)
  - Settings file persistence and file-system watcher
  - Application menu setup and keyboard shortcut routing
  - Project path management and fs watcher lifecycle

- **Key Services & Modules**:
  - `src/main/services/SettingsService.ts`: Manages settings.json read/write, validation, event emissions
  - `src/main/git/gitService.ts`: Wraps simple-git; initialized per project
  - `src/main/ipc/` handlers: Router functions for IPC channels (gitHandlers, settingsHandlers, storeHandlers)
  - `src/main/store/`: Electron-store integration for app state (activeProject, recentProjects, legacy settings)

### Preload Script (`src/preload/`)

- **Entry**: `src/preload/index.ts`
- **Responsibilities**:
  - Expose safe IPC method signatures to renderer via `contextBridge.exposeInMainWorld('api', ...)`
  - All methods are top-level functions (no nested objects with methods)
  - Typed return values (Promises with resolved types)

- **API Categories** (exposed as `window.api.*`):
  - File operations: `fsReadFile`, `fsWriteFile`, `fsCreateFile`, `fsDeleteFile`, etc.
  - Terminal: `terminalSpawn`, `terminalInput`, `terminalResize`, `terminalKill`
  - Git: `gitStatus`, `gitStage`, `gitCommit`, `gitPush`, `gitLog`, `gitBranches`, etc.
  - Settings: `settingsGet`, `settingsSet`, `settingsGetAll`, `settingsReset`
  - Project: `projectSetPath`, `openFolder`
  - Store: `storeGet`, `storeSet` (legacy)
  - Listeners: `onFsChanged`, `onGitChanged`, `onTerminalData`, `onTerminalExit`, `onSettingsChanged`, `onMenuAction`

### Renderer (`src/renderer/src/`)

- **Entry**: `src/renderer/src/main.ts`, mounts Vue app to `#app`
- **Responsibilities**:
  - User interface via Vue 3 SPA
  - View routing (Welcome, Spec, Chat, Code, Review, Settings, VersionControl)
  - Reactive state management via Pinia stores
  - Component composition using Nuxt UI v4.5 (standalone)
  - Theme synchronization (runtime color overrides for Nuxt UI, Monaco, xterm)
  - Terminal rendering and interaction (xterm)
  - Keyboard shortcut handling and command dispatch

## Data Flow

### Initialization Flow

1. Main process starts, creates BrowserWindow
2. Preload script loads; exposes `window.api` via contextBridge
3. Renderer Vue app initializes:
   - Pinia stores created
   - `useThemeSync` composable registered in App.vue (watches settings, pushes theme updates)
   - Vue Router guards setup (requires project for project routes)
   - Event listeners attached (`onFsChanged`, `onGitChanged`, `onTerminalData`, `onSettingsChanged`)
4. App routes to `/welcome` or auto-reopens last project if enabled
5. User opens a project → main sets `currentProjectPath`, initializes Git, starts fs watcher

### Project Operations Flow

1. User selects project folder via dialog
2. Renderer calls `window.api.openFolder()` → main shows file picker dialog
3. Main sets `currentProjectPath`, calls `initGit(path)`, starts fs watchers
4. Main emits `project:reopen` event to renderer
5. Renderer receives event, updates `useAppStore().currentProject`
6. Git store auto-subscribes to `git:changed` IPC event and refetches status

### File Editing & Saving Flow

1. User edits file in Monaco editor (CodeView.vue)
2. On save, renderer calls `window.api.fsWriteFile(path, content)`
3. Main validates path is within project, writes to disk
4. fs.watch detects change, main emits `fs:changed` IPC event
5. Renderer receives event, stores update file system state
6. File explorer refreshes if that directory is expanded

### Terminal Spawn & Interaction Flow

1. User opens terminal tab
2. Renderer calls `window.api.terminalSpawn({ id, shell, cwd })`
3. Main spawns PTY via node-pty, registers in `ptyRegistry`
4. PTY data event → main sends `terminal:data` IPC to renderer
5. User types → renderer sends `terminal:input` IPC to main
6. Main writes to PTY stdin
7. PTY exits → main sends `terminal:exit` IPC, cleans up registry

### Settings Persistence Flow

1. User changes setting in Settings view
2. Renderer calls `window.api.settingsSet(key, value)`
3. Main SettingsService validates, writes to settings.json
4. Main fs.watch detects write, emits `settings:changed` IPC with full settings object
5. Renderer Pinia settings store receives event, updates in-memory cache
6. `useThemeSync` watcher fires (if appearance settings changed), pushes updates to Nuxt UI/Monaco/xterm

### Git Status & Version Control Flow

1. Main fs.watch detects `.git/HEAD` or `.git/index` change
2. Main sends `git:changed` IPC event to renderer
3. Renderer git store's listener refetches status (`window.api.gitStatus()`)
4. VersionControl view auto-refreshes file statuses, branch info
5. User stages/commits → renderer calls `window.api.gitStage()`, `window.api.gitCommit()`, etc.

## Key Abstractions

### Pinia Stores (Renderer State Management)

- **`useAppStore`**: Current project, file explorer/terminal panel visibility, terminal panel height
- **`useGitStore`**: Branch, isDirty, file statuses (staged, unstaged, untracked), log
- **`useCodeStore`**: Open tabs, active tab, file cursor positions, unsaved state
- **`useTerminalStore`**: Terminal tabs, active tab, session registry, resizing
- **`useSpecStore`**: Spec file state (path, content, template)
- **`useChatStore`**: Chat messages, agent config
- **`useSettingsStore`**: In-memory settings cache, getter/setter methods, validation
- **`useTimelineStore`**: Timeline events, stream state

### Composables (Renderer Logic & Lifecycle)

- **`useThemeSync`**: Central theme orchestrator; watches appearance settings, applies to Nuxt UI colors, Monaco editor, xterm
- **`useFileSystem`**: File I/O wrappers; wraps window.api.fs\* calls
- **`useShortcuts`**: Keyboard binding registration and dispatch
- **`useCommandRegistry`**: Command palette and menu action routing
- **`useEditorMenuItems`**: Generate context menus for Monaco editor
- **`useDialog`**: Modal/confirmation dialogs (e.g., delete file confirm)
- **`useKickoff`**: Agent spawn and chat kickoff logic
- **`useReviewBridge`**: Bridge between renderer and review iframe communication
- **`useAgentConfig`**: Agent shell/cwd configuration

### Main Process Services

- **`SettingsService`**: Settings.json lifecycle (load, validate, watch, write), EventEmitter for change notifications
- **`gitService`**: Singleton simple-git wrapper, project-scoped lifecycle

### IPC Handlers

- **`gitHandlers`**: Register git:\* IPC channels (status, diff, commit, log, etc.)
- **`settingsHandlers`**: Register settings:\* IPC channels (get, set, reset, file operations)
- **`storeHandlers`**: Register store:\* IPC channels (legacy electron-store get/set)

### Shared Type & Config

- **`src/shared/settings/schema.ts`**: Single source of truth for all settings keys, types, defaults, and metadata (validation rules)
- **`src/shared/settings/ansiPalettes.ts`**: ANSI color palette presets for terminal theming
- **`src/shared/menuSchema.ts`**: Menu structure and keyboard shortcuts (text source)
- **`src/shared/commands.ts`**: Command registry (action names and metadata)
- **`src/shared/shortcuts.ts`**: Default keyboard binding map

## Entry Points

### Main Process

- **`src/main/index.ts`** (compiled to `out/main/index.js`)
  - Electron app lifecycle
  - Window creation and teardown
  - IPC handler registration
  - File watcher and PTY registry setup

### Preload

- **`src/preload/index.ts`** (compiled to `out/preload/index.js`)
  - contextBridge API exposure
  - Typed function wrappers for renderer consumption

### Renderer

- **`src/renderer/src/main.ts`** (entry point for vite dev server)
  - Creates Vue app instance
  - Mounts Pinia, Nuxt UI plugin, Vue Router
  - Initializes custom icon library (Lucide)
  - Mounts to `#app` DOM element

### Build Entry

- **`package.json`**: `"main": "./out/main/index.js"` — Electron entry point
- **`electron.vite.config.ts`**: Build configuration for all three targets (main, preload, renderer)
  - Main: Node/Electron target, external dependencies (node-pty)
  - Preload: Minimal bundle
  - Renderer: Vite SPA build with Vue, Tailwind, Nuxt UI

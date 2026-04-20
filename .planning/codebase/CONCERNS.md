# Concerns & Technical Debt

## TODOs / FIXMEs

No `TODO` or `FIXME` comments found in the TypeScript/Vue source files. The codebase is relatively clean of inline debt markers.

---

## Technical Debt

### 1. File Watcher Duplication

File watcher setup logic is duplicated across multiple locations (main process, git service, and renderer IPC handlers). Should be consolidated into a single `FileWatcherService`.

- `src/main/` — multiple watcher registrations

### 2. Settings File Path as Module-Level State

Settings file path is stored as module-level state rather than being resolved per-call or injected. Can cause issues if the app changes user directories at runtime.

- `src/main/` settings handlers

### 3. PTY Registry Cleanup Race Condition

PTY processes are tracked in a registry, but cleanup on process exit may have race conditions — the exit handler can fire after a new PTY with the same ID is registered.

- `src/main/` terminal/PTY handlers

### 4. Inconsistent Error Handling in Git Handlers

Git IPC handlers have inconsistent error handling — some use try/catch and return structured errors, others let errors propagate unhandled.

- `src/main/` git IPC handlers

### 5. Shell Escape Logic Not Fully Vetted

Shell command building for terminal invocation uses string interpolation that has not been fully audited for edge cases with special characters in file paths.

### 6. TypeScript `any` Casts in Command Registry

The command registry (Phase 2.9) uses `any` casts in some dispatch paths, weakening type safety.

- `src/renderer/src/` command palette / registry

### 7. IPC Listeners Not Unsubscribed

Some renderer components register IPC event listeners (`ipcRenderer.on`) without corresponding cleanup in `onUnmounted`, risking memory leaks on route/component changes.

### 8. Timeline Events Not Persisted

The Timeline store (Phase 3 prep) accumulates events only in memory — no disk persistence. Long sessions or restarts lose all timeline history.

### 9. CSS Color Utilities Missing Validation

Theme/color utility functions lack input validation; passing unexpected color formats can produce silent NaN or empty-string results.

- `src/renderer/src/` theme composables

---

## Security Concerns

### Electron Sandbox Disabled

`sandbox: false` is set in BrowserWindow creation, which disables Chromium's sandbox for the renderer process. This widens the attack surface if any renderer-accessible code can be exploited.

- `src/main/index.ts`

### Shell Injection Risk

Terminal command construction (spawning shells, running git) uses string concatenation with user-supplied project paths. A path containing shell metacharacters could escape the intended command.

### IPC Handlers Lacking Input Validation

Several IPC handlers in the main process trust renderer-supplied arguments (file paths, git refs, shell commands) without sanitizing or validating them.

### Exposed Filesystem APIs Without Limits

Preload exposes file read/write APIs that don't restrict path scope to the open project directory, allowing a renderer bug to access arbitrary file system paths.

---

## Performance Concerns

### File Watcher Scalability

The current file watcher implementation does not filter by `.gitignore` or limit watch depth, which will cause high CPU/memory usage on large repos with many files (e.g., `node_modules` if not excluded).

### Git Status Called Too Frequently

Git status is polled or triggered on every file change event rather than being debounced or throttled, which can cause excessive `git status` subprocess spawning on active editors.

### Timeline Store Unbounded Growth

The Timeline event store appends events indefinitely with no eviction policy. Long-running sessions will accumulate unbounded memory usage.

---

## Fragile Areas

### Monaco Editor Lifecycle Management

Monaco editor instances are created/destroyed during view transitions, but the lifecycle (mount, resize observer, theme re-apply) is not fully robust — theme or size glitches can appear after tab switching.

- `src/renderer/src/` Monaco components

### Git Watcher May Miss Atomic File Changes

The git file change watcher uses `fs.watch` which can miss atomic file replacements (common with git operations that write then rename). Should use `chokidar` with `awaitWriteFinish`.

### Settings Validation Incomplete

Settings loaded from disk are not validated against the schema on startup — corrupted or partially-migrated settings files can cause silent failures or runtime errors.

- `src/shared/settings/schema.ts`

### Terminal Resize Race Condition

Terminal panel resize events can race with PTY initialization, causing the initial terminal size to be incorrect until the next resize event.

---

## Missing Features / Gaps

- **No git conflict resolution UI** — merge conflicts must be resolved externally
- **No agent streaming status indicator** — no visual feedback when a CLI agent is mid-stream
- **No settings validation error display** — schema violations are silently ignored or crash
- **No `.gitignore` respect in file watcher** — watcher fires for all files including ignored ones
- **No editor undo/redo across tabs** — Monaco undo history is per-instance, not persisted across tab close/reopen
- **Phase 2.75 WS-C through WS-F deferred** — settings panels, keyboard shortcut editor, JSON settings editing are not yet built

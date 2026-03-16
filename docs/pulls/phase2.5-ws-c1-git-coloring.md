# WS-C-1: IPC Expansion + Explorer Git Status Coloring

**Branch:** `phase2.5/ws-c-git-coloring`
**Card:** https://www.notion.so/323735a359b2817aad43ef3576dfb7a4
**Phase:** Phase 2.5 — QoL and Polish Pass #1

## Summary

Promotes git file status from a VersionControl-only concern to a shared Pinia store, wiring per-file and per-directory color cues into the File Explorer so files reflect their git state at a glance.

- **`git:fileStatuses` IPC channel** — New `ipcMain.handle` in `gitHandlers.ts` that runs `git status --porcelain=v1` and maps each line to a typed status value (`new`, `modified`, `staged`, `staged_modified`, `untracked`, `ignored`). Exposed through the contextBridge preload with a matching type declaration.
- **`gitStatusStore` (Pinia)** — New setup store in `stores/gitStatus.ts` that calls `git:fileStatuses` and maintains two reactive maps: one keyed by relative file path, one pre-computed per directory (propagating the highest-priority child status up the tree). Updates are in-place to minimise re-renders.
- **Explorer git coloring** — `FileTreeNode.vue` reads the store via `gitColorClass` computed property and applies `text-blue-400` (new/staged), `text-yellow-400` (modified), `text-green-400` (staged\_modified or untracked), or `opacity-45` (ignored) to the node label. Dotfile `opacity-50` overrides removed so dotfiles participate in status coloring normally.
- **Refresh triggers** — `FileExplorer.vue` calls `gitStatusStore.refresh()` on project open and on a debounced `onFsChanged` event. `VersionControl.vue` calls it inside `refreshAll()`, which runs after every git action (stage, unstage, commit, push, pull, fetch, merge, rebase).
- **Feedback-loop and flicker fixes** — `.git/` directory events suppressed at the watcher source; FS-triggered refresh debounced to 300 ms; map updated in-place rather than replaced to avoid full re-renders; git state preserved on transient errors (lock contention, etc.).
- **Inline create focus fix** — `inlineCreateType` set before any async work in `startCreate` so the `handleClick` guard is effective during directory loads. `commitCreate` no longer dismisses the input on an empty blur; the `@blur` handler removed in favour of `@focusout` with re-focus reclaim, keeping the input active until Enter or Escape.
- **Lint fixes** — Resolved 8 pre-existing lint errors across composables and components (missing return types, unused exhaustiveness-check params, `no-this-alias` in terminal store action).

## Files Changed

- `src/main/ipc/gitHandlers.ts` — Added `git:fileStatuses` handler (porcelain parsing + status mapping)
- `src/main/index.ts` — Registered `git:fileStatuses` handler on startup
- `src/preload/index.ts` — Exposed `gitFileStatuses` through contextBridge
- `src/preload/index.d.ts` — Added `gitFileStatuses` type declaration
- `src/renderer/src/stores/gitStatus.ts` — New `useGitStatusStore` with `refresh()`, `getFileStatus()`, `getDirStatus()`
- `src/renderer/src/types/git.ts` — Added `GitFileStatus` and `GitFileStatusValue` types
- `src/renderer/src/types/index.ts` — Re-exported new git types
- `src/renderer/src/components/FileExplorer.vue` — Added store import, project-open and FS-change refresh triggers, `.git/` suppression, debounced refresh
- `src/renderer/src/components/FileTreeNode.vue` — Added `gitColorClass` computed, removed dotfile `opacity-50` overrides, fixed inline create focus (guard + focusout reclaim)
- `src/renderer/src/views/VersionControl.vue` — `refreshAll()` calls `gitStatusStore.refresh()` after every git action
- `src/renderer/src/composables/useGitStatus.ts` — Added explicit return type; added `Ref` import
- `src/renderer/src/composables/useAgentConfig.ts` — `eslint-disable` for complex return type
- `src/renderer/src/composables/useEditorMenuItems.ts` — `eslint-disable` for complex return type
- `src/renderer/src/composables/useKickoff.ts` — `eslint-disable` for complex return type
- `src/renderer/src/composables/useSettings.ts` — `eslint-disable` for complex return type
- `src/renderer/src/composables/useSpecFiles.ts` — `eslint-disable` for complex return type
- `src/renderer/src/components/TerminalPanel.vue` — Added return types to `getTab` and `onTabSelect`
- `src/renderer/src/components/Timeline.vue` — Added `eslint-disable` for exhaustiveness-check params
- `src/renderer/src/stores/terminal.ts` — Removed redundant `const store = this` alias in arrow-function callback

## Test Plan

- [ ] Open a project with a git repo — new staged files appear in blue in the explorer
- [ ] Modify a tracked file without staging — file appears in yellow
- [ ] Stage a modified file — file appears in green
- [ ] Create a new untracked file — file appears in green
- [ ] Add a file to `.gitignore` — file appears faded (reduced opacity)
- [ ] Confirm folder nodes reflect the highest-priority status of their children
- [ ] Perform a git action in the VC panel (stage, commit, push, etc.) — explorer colors update without a manual refresh
- [ ] Save a file in the editor — explorer colors update within ~300 ms (debounced FS refresh)
- [ ] Open a project that is not a git repo — no color classes applied, no errors
- [ ] Close the project — no color classes applied
- [ ] Dotfiles (`.gitignore`, `.env`, etc.) receive git status colors normally — not unconditionally faded
- [ ] Right-click a directory → New File — inline input appears and stays focused; typing and pressing Enter creates the file
- [ ] Right-click a directory → New File — pressing Escape cancels without creating anything

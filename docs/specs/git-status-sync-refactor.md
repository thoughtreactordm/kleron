# Git Status Sync Refactor

## Problem

Git status reporting in the BottomBar is unreliable. The dirty indicator and branch name go stale immediately after project open and only update when the user explicitly triggers a git operation through the UI. File edits, terminal-executed git commands, and agent-driven git operations all produce no BottomBar refresh.

## Root Cause: Two Unsynchronized Systems

There are two separate, uncoordinated git status systems:

1. **`useGitStatus` composable** → calls `git:status` IPC → returns `{ branch, isDirty }` → consumed by `BottomBar.vue`
2. **`useGitStatusStore` Pinia store** → calls `git:fileStatuses` IPC → returns per-file statuses → consumed by `FileExplorer.vue` and `VersionControl.vue`

The BottomBar has **no file system event subscription**. It refreshes only at mount, on project switch, or after a branch operation the user triggers manually. The file status store refreshes via `fs:changed` events, but only because `FileExplorer.vue` wires that up inside its own `onMounted` — making the renderer component responsible for driving git state, which is fragile.

### The Trigger Chain (Current)

```
File changes on disk
  → fs.watch() in main process (150ms debounce), .git/ excluded
  → 'fs:changed' pushed to renderer
  → FileExplorer.vue catches it (if mounted), waits 1000ms
  → gitStatusStore.refresh() called → file tree re-colors ✓
  → BottomBar: nothing ✗
```

### Additional Gaps

- **`.git/` is excluded from the file watcher** — so git operations that only modify `.git/` (commit, checkout, pull, merge, stage) produce no `fs:changed` event, meaning even FileExplorer won't reflect those changes until a working-tree file also changes.
- **Terminal git commands** (run by user or by Phase 3 agents) produce zero UI refresh.
- **Project switch race condition**: both stores concurrently invoke separate IPC calls with no ordering guarantee.
- **Stacked debounces**: 150ms in main + 1000ms in FileExplorer = 1.15s total latency, both applied even for immediate git state queries.

---

## Target Architecture

### Principle

The main process owns git truth and emits a single unified `git:changed` event. The renderer has one store that subscribes once. All components read from that one store.

---

### Layer 1 — Main Process: Watch `.git/HEAD` and `.git/index`

Add targeted watches on two files alongside the existing `fs.watch`:

- **`.git/HEAD`** — changes on branch checkout and commit
- **`.git/index`** — changes on stage, unstage, reset, and commit

When either fires, emit a **`git:changed`** event to the renderer (debounced, ~150ms). This is separate from `fs:changed`, which remains a file-tree-only signal.

Remove git refresh from the `fs:changed` pipeline entirely — that event is now purely for the file explorer tree reload.

This makes terminal-executed git commands self-healing: agents running `git add`, `git commit`, etc. touch these files automatically, which triggers the watcher, which triggers the renderer refresh. No special agent handshake required.

---

### Layer 2 — Preload

Expose `onGitChanged(callback)` via `contextBridge` alongside the existing `onFsChanged`.

---

### Layer 3 — Renderer: One Store

**Consolidate `useGitStatus.ts` + `gitStatus.ts`** into a single Pinia store (e.g., `src/renderer/src/stores/git.ts`) that exposes:

```ts
{
  branch: string | null
  isDirty: boolean
  fileStatuses: Map<string, string>   // filepath → porcelain status
  dirStatuses: Map<string, string>    // dir → aggregate status
  refresh(): Promise<void>
}
```

`refresh()` fetches both `git:status` and `git:fileStatuses` before updating reactive state (batch, not sequential updates to avoid intermediate renders).

**Subscribe once in `App.vue`** (or a plugin):

```ts
window.api.onGitChanged(() => gitStore.refresh())
```

This replaces FileExplorer as the event router.

---

### Layer 4 — Component Cleanup

Once the unified store exists and `App.vue` subscribes to `git:changed`:

- **`BottomBar.vue`**: read `branch` and `isDirty` from the unified store; remove manual `refresh()` calls after branch operations (the `.git/HEAD` watcher handles it)
- **`FileExplorer.vue`**: remove git refresh from `onFsChanged` handler; read `fileStatuses` / `dirStatuses` from unified store as before
- **`VersionControl.vue`**: remove per-operation `refreshAll()` / `refreshGitStatus()` / `gitStatusStore.refresh()` calls; the `.git/index` watcher makes them redundant

---

## Files to Change

| File                                               | Change                                                                                                    |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `src/main/index.ts`                                | Add `.git/HEAD` + `.git/index` watchers; emit `git:changed`; remove git refresh from `fs:changed` handler |
| `src/preload/index.ts`                             | Expose `onGitChanged` via contextBridge                                                                   |
| `src/renderer/src/stores/git.ts`                   | New unified store (replaces `gitStatus.ts` + `useGitStatus.ts`)                                           |
| `src/renderer/src/composables/useGitStatus.ts`     | Delete                                                                                                    |
| `src/renderer/src/stores/gitStatus.ts`             | Delete                                                                                                    |
| `src/renderer/src/App.vue`                         | Subscribe to `onGitChanged` → `gitStore.refresh()`                                                        |
| `src/renderer/src/components/layout/BottomBar.vue` | Read from unified store; remove manual refresh calls                                                      |
| `src/renderer/src/components/FileExplorer.vue`     | Remove git refresh from `onFsChanged`; read from unified store                                            |
| `src/renderer/src/views/VersionControl.vue`        | Remove per-operation refresh calls; read from unified store                                               |

---

## What This Fixes

| Scenario                          | Before                       | After                                          |
| --------------------------------- | ---------------------------- | ---------------------------------------------- |
| User edits a file                 | BottomBar stays clean        | BottomBar goes dirty within ~150ms             |
| User runs `git add .` in terminal | No refresh                   | `.git/index` watcher fires → refresh           |
| Agent runs `git commit`           | No refresh                   | `.git/HEAD` + `.git/index` fire → refresh      |
| User checks out branch            | Refreshes (manual call only) | `.git/HEAD` watcher fires → refresh            |
| User pulls from remote            | No refresh                   | `.git/HEAD` watcher fires → refresh            |
| Project switch                    | Concurrent IPC race          | Single store, single refresh on project change |

---

## Constraints

- Do not use Nuxt-specific APIs — renderer is a plain Vue 3 SPA
- Settings store is `useSettingsStore` (Pinia) — follow the same pattern for the unified git store
- TypeScript throughout — main, preload, renderer
- Keep IPC handler names in `gitHandlers.ts` unchanged — only the renderer consumption and main-side event emission change
- Run `pnpm lint` and `pnpm build` before committing; fix any errors before marking done

---
phase: 02-stream-parser-worktree-foundation-ws-a-ws-b
plan: 02
subsystem: git-worktree-service
tags: [git, worktree, ipc, electron, main-process, preload]
dependency_graph:
  requires: []
  provides: [worktree-ipc-channels, WorktreeService, preload-worktree-bridge]
  affects: [renderer-worktree-store, agent-kickoff-integration]
tech_stack:
  added: []
  patterns: [simple-git-raw-commands, ipc-handler-registration, contextbridge-preload]
key_files:
  created:
    - src/main/git/WorktreeService.ts
    - src/main/ipc/worktreeHandlers.ts
  modified:
    - src/main/index.ts
    - src/preload/index.ts
    - src/preload/index.d.ts
decisions:
  - 'Used fs/promises readFile + appendFile (not node: prefix) to match project import conventions'
  - 'listWorktrees returns partial WorktreeInfo with empty agentLabel/terminalId — renderer store owns live status'
  - 'mergeWorktree auto-aborts on conflict detection to leave repo in clean state'
  - 'removeWorktree swallows worktree remove errors on Windows file locking but still attempts branch delete'
metrics:
  duration: ~15min
  completed: '2026-03-20'
  tasks_completed: 2
  files_changed: 5
requirements_met: [WTREE-01, WTREE-04]
---

# Phase 02 Plan 02: Worktree IPC Infrastructure Summary

**One-liner:** WorktreeService with full git worktree lifecycle (create/list/merge/remove/diff) wired through 5 IPC channels to the renderer via typed preload bridge.

## What Was Built

### Task 1: WorktreeService (9b6d5b1)

`src/main/git/WorktreeService.ts` provides:

- **`createWorktree`** — generates a unique `wt-{timestamp}-{shortHash}` id, creates a `wt/{timestamp}-{shortHash}` branch, places the worktree at `.claude/worktrees/{id}` inside the project, calls `ensureGitignore` before first creation, returns `WorktreeInfo` with `status: 'running'`
- **`listWorktrees`** — runs `git worktree list --porcelain`, parses blocks, filters to `wt/` branches, returns array of partial `WorktreeInfo` (git-level only)
- **`mergeWorktree`** — merges branch, detects conflicts via regex, auto-aborts on conflict, returns `{ success, error? }` never throws
- **`removeWorktree`** — `--force` worktree remove + branch delete, each wrapped in try/catch for Windows file locking resilience
- **`getWorktreeDiff`** — three-dot range diff for file names and per-file patches
- **`ensureGitignore`** — appends `.claude/worktrees/` entry if absent (creates file if needed)
- **`WorktreeInfo` interface** — exported type used across IPC boundary

### Task 2: IPC Wiring (5e08f69)

**`src/main/ipc/worktreeHandlers.ts`** — `registerWorktreeHandlers()` registers 5 channels:

- `worktree:create` — delegates to `createWorktree`
- `worktree:list` — delegates to `listWorktrees`
- `worktree:merge` — delegates to `mergeWorktree`
- `worktree:discard` — delegates to `removeWorktree`
- `worktree:getDiff` — delegates to `getWorktreeDiff`

**`src/main/index.ts`** — `registerWorktreeHandlers()` called after `registerGitHandlers()`

**`src/preload/index.ts`** — 5 typed bridge methods added to `api` object:
`worktreeCreate`, `worktreeList`, `worktreeMerge`, `worktreeDiscard`, `worktreeGetDiff`

**`src/preload/index.d.ts`** — matching type declarations added to `Window.api` interface

## Commits

| Task | Commit  | Description                                                                              |
| ---- | ------- | ---------------------------------------------------------------------------------------- |
| 1    | 9b6d5b1 | feat(02-02): create WorktreeService with create, list, merge, remove, getDiff operations |
| 2    | 5e08f69 | feat(02-02): wire WorktreeService through IPC handlers and preload bridge                |

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Convention] Changed `node:path`/`node:fs/promises` imports to `path`/`fs/promises`**

- **Found during:** Task 1 implementation
- **Issue:** Plan spec used `node:` protocol imports, but project convention (as used in `src/main/index.ts`) uses bare module names
- **Fix:** Changed to `import path from 'path'` and `import { readFile, appendFile } from 'fs/promises'`
- **Files modified:** src/main/git/WorktreeService.ts

None other — plan executed closely as written.

## Known Stubs

None. WorktreeService returns real data from git commands. Preload bridge uses correct IPC invocations.

## Success Criteria Verification

- [x] WorktreeService.ts exports create, list, merge, remove, getDiff, ensureGitignore
- [x] worktreeHandlers.ts registers 5 IPC channels
- [x] Preload bridge exposes 5 worktree methods with correct return types
- [x] main/index.ts calls registerWorktreeHandlers()
- [x] TypeScript structure is correct across all three process boundaries

## Self-Check: PASSED

Files verified to exist:

- src/main/git/WorktreeService.ts — FOUND
- src/main/ipc/worktreeHandlers.ts — FOUND
- src/preload/index.ts (modified) — FOUND
- src/preload/index.d.ts (modified) — FOUND
- src/main/index.ts (modified) — FOUND

Commits verified:

- 9b6d5b1 — FOUND
- 5e08f69 — FOUND

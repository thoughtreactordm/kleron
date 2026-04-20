---
phase: 02-stream-parser-worktree-foundation-ws-a-ws-b
plan: 07
subsystem: worktree
tags: [gap-closure, worktree, diff, merge, ipc]
dependency_graph:
  requires: []
  provides: [working worktree diff review, working worktree merge with auto-commit]
  affects: [src/main/git/WorktreeService.ts, src/renderer/src/components/Timeline.vue]
tech_stack:
  added: []
  patterns: [simple-git -C flag for worktree-scoped git commands, two-strategy diff detection]
key_files:
  created: []
  modified:
    - src/main/git/WorktreeService.ts
    - src/main/ipc/worktreeHandlers.ts
    - src/preload/index.ts
    - src/preload/index.d.ts
    - src/renderer/src/components/Timeline.vue
decisions:
  - getWorktreeDiff uses two-strategy approach: committed branch diffs first, then uncommitted worktree changes via git -C
  - mergeWorktree auto-commits uncommitted changes in the worktree before merging; returns merged:false for truly empty worktrees
  - fsReadFile used to read uncommitted new files from worktree disk in handleWorktreeReview fallback
metrics:
  duration: ~4 minutes
  completed: '2026-03-21T00:25:23Z'
  tasks_completed: 2
  files_modified: 5
---

# Phase 02 Plan 07: Fix Worktree Diff Review and Merge Summary

**One-liner:** Fixed worktree review and merge by adding two-strategy diff detection (committed branch diffs + uncommitted worktree changes via `git -C`) and auto-commit before merge.

## What Was Built

The worktree review and merge workflow was broken end-to-end because agents write files in worktree directories without committing. Branch-tip comparisons returned empty diffs, and merges were no-ops.

### Fix: `getWorktreeDiff` (two-strategy approach)

1. **Strategy 1** (unchanged behavior): `git diff --name-only currentBranch...branchName` — if the agent committed, this returns diffs immediately.
2. **Strategy 2** (new): When no committed diffs exist and `worktreePath` is provided, scans the worktree directory for unstaged, staged, and untracked changes using `git -C <path> diff/ls-files`. Per-file patches use `git -C <path> diff HEAD -- <file>`; untracked files get a `new file: <path>` marker.

### Fix: `mergeWorktree` (uncommitted-changes auto-commit)

1. Checks if branch has commits ahead via `git log currentBranch..branchName`.
2. If no commits and `worktreePath` provided: checks `git -C <path> status --porcelain`. If changes found, runs `git -C <path> add -A && git -C <path> commit` before merging.
3. Returns `{ success: true, merged: false }` when worktree is truly empty (no commits, no changes).
4. Returns `{ success: boolean, merged: boolean, error?: string }` — callers now distinguish real merges from no-ops.

### IPC and Preload Updates

- `worktree:getDiff` handler: accepts optional `worktreePath` and forwards to `getWorktreeDiff`.
- `worktree:merge` handler: accepts optional `worktreePath` and forwards to `mergeWorktree`.
- Preload `worktreeMerge`/`worktreeGetDiff`: signatures updated with optional `worktreePath`.
- `index.d.ts`: type declarations updated with `merged` field and `worktreePath` parameter.

### Timeline.vue Handler Updates

- `handleWorktreeReview`: passes `wt.path` to `worktreeGetDiff`; for uncommitted files where branch ref returns empty, falls back to `window.api.fsReadFile(worktreeFilePath)` to read from disk.
- `handleWorktreeMerge`: passes `wt.path` to `worktreeMerge`; handles three distinct outcomes:
  - `success && merged` → cleanup + success toast
  - `success && !merged` → "Nothing to merge" warning toast
  - `!success` → conflict warning toast with Open Terminal action

## Commits

| Task | Commit  | Description                                                                        |
| ---- | ------- | ---------------------------------------------------------------------------------- |
| 1    | 8d0537b | fix(02-07): fix getWorktreeDiff and mergeWorktree for uncommitted worktree changes |
| 2    | 51ed768 | fix(02-07): wire worktreePath through IPC and update Timeline.vue handlers         |

## Deviations from Plan

None — plan executed exactly as written. The `fsReadFile` IPC (used in the reviewer fallback) already existed in the preload bridge, so no new IPC was needed.

## Known Stubs

None.

## Self-Check: PASSED

- `src/main/git/WorktreeService.ts` — modified, exists
- `src/main/ipc/worktreeHandlers.ts` — modified, exists
- `src/preload/index.ts` — modified, exists
- `src/preload/index.d.ts` — modified, exists
- `src/renderer/src/components/Timeline.vue` — modified, exists
- Commits 8d0537b and 51ed768 — confirmed in git log
- `npx tsc --noEmit` — passed with no errors

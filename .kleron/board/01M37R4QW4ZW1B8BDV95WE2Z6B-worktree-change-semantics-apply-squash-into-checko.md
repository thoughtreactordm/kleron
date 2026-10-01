---
taskId: 01M37R4QW4ZW1B8BDV95WE2Z6B
title: >-
  Worktree change semantics: Apply = squash into checkout, staged not committed;
  DiffTab Apply stages
status: in-review
priority: high
labels:
  - experience-modes
  - git
  - worktrees
  - chat
workstream: WS24
workstreamId: WS24-11
effort: high
order: 1
created: '2026-09-23T18:23:42.978Z'
updated: '2026-09-29T19:11:33.790Z'
---
**Goal:** Give chat worktree changes a predictable landing: **Apply leaves the result staged in the checkout, not committed**, so the user reviews and commits it themselves. This is the main-process foundation for the Changes card (WS24-13), and it fixes the current gaps. Applies in **every mode**. Spec: [[spec-experience-modes]] § 4.9.

### Current behavior (audit 2026-09-23)
- `ChatDiffCard.vue` is informational only. Its "Diff" button opens `DiffTab`, whose **Apply writes straight to disk via `fsWriteFile`** and never stages.
- `mergeWorktree` (`useWorktreeActions.ts` → `WorktreeService`) **auto-commits** uncommitted worktree changes as `chore: agent changes from <branch>`, runs a real `git merge` into the checkout, and then discards the worktree. The user can't review what landed. The only entry points are `AgentRunCard.vue` (Agents panel) and `KanbanCardPopover.vue`.

### Scope
- New main-side operation `worktreeApplyToIndex(worktreeId)` in `WorktreeService` with IPC + preload:
  1. Commit any uncommitted worktree changes **on the throwaway worktree branch** (internal; the commit never lands as-is).
  2. **Pre-flight conflict check without touching the checkout:** `git merge-tree --write-tree` against the checkout HEAD (check the minimum git version, with a fallback). Also refuse if the checkout has uncommitted changes to overlapping paths. On conflict, return a structured error listing the files, and leave the checkout untouched.
  3. `git merge --squash <branch>` → the changes are staged, with no commit and no MERGE_HEAD.
  4. Discard the worktree + branch (existing `worktreeDiscard`) only after the squash succeeds.
  5. Return `{ files: {path, status, additions, deletions}[] }` for the card to render.
- `worktreeDiscardChanges(worktreeId)`: explicit discard (reuses `worktreeDiscard`).
- **Scope of the change:** conversation-bound chat worktrees (tagged with `conversationId`) use apply-to-index. Kanban/task worktree **Merge** in `AgentRunCard` / `KanbanCardPopover` keeps its current merge-commit behavior, because the task lifecycle depends on it. Replace only the generic auto-commit message there with one derived from the card/branch. Flag this to the reviewer if you think task merges should also move to staged.
- **DiffTab Apply:** after `fsWriteFile`, run `git add <path>` in the repo that owns `applyPath` (resolve via the existing multi-root owner lookup), so an accepted diff is staged. Keep the no-op for untracked-outside-repo paths.
- Main-side logic stays electron-free where tested ([[vitest-no-electron-stub]]).

### Tests
- `worktreeApplyToIndex` against a temp repo:
  - clean apply → staged, HEAD unchanged
  - conflicting apply → checkout untouched, conflict file list returned
  - dirty-overlap refusal
  - worktree removed only on success
- DiffTab apply stages the file.

### Verify
- A chat in a worktree edits 2 files → Apply → `git status` shows both staged, no new commit, worktree gone.
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
Push → in-review.

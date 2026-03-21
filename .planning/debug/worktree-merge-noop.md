---
status: diagnosed
trigger: "Merge Branch on a worktree reports success (toast appears) but nothing is actually merged"
created: 2026-03-20T00:00:00Z
updated: 2026-03-20T00:00:00Z
---

## Current Focus

hypothesis: The merge succeeds as "Already up to date" (no-op) because the worktree branch has no new commits — the agent edits files but does not commit them to the worktree branch. simple-git returns without throwing for this case, so mergeWorktree returns {success: true} and the success toast fires.
test: Code trace of all layers confirms this is the only scenario that matches the reported symptoms
expecting: n/a — diagnosis complete
next_action: report root cause

## Symptoms

expected: Clicking "Merge Branch" merges worktree branch changes into the current project branch
actual: Toast says "Worktree merged and cleaned up" (success) but no changes appear on the current branch
errors: none — success path fires
reproduction: create worktree, agent makes changes, click Merge Branch
started: since feature was implemented

## Eliminated

- hypothesis: Merge targets the wrong branch
  evidence: getGit() is initialized once with projectPath; git.merge([branchName]) merges INTO the main worktree's current branch. This is correct.
  timestamp: 2026-03-20

- hypothesis: simple-git .merge() silently fails or throws unexpectedly
  evidence: Read simple-git source (dist/cjs/index.js). mergeTask runs "git merge ...args". Parser only sets failed=true when conflicts.length > 0. For clean merge or "Already up to date", returns without throwing. For conflict, throws GitResponseError which is caught and handled.
  timestamp: 2026-03-20

- hypothesis: removeWorktree undoes the merge
  evidence: removeWorktree runs AFTER merge returns {success: true}. It deletes the worktree directory and force-deletes the branch. Deleting a merged branch does not undo the merge — commits remain reachable from the target branch.
  timestamp: 2026-03-20

- hypothesis: Race condition between merge and cleanup
  evidence: handleWorktreeMerge uses sequential awaits — merge completes before discard begins. No race.
  timestamp: 2026-03-20

- hypothesis: Branch name is passed incorrectly through IPC
  evidence: Traced full chain: Timeline.vue passes wt.branch -> preload wraps in {branchName} -> IPC handler destructures {branchName} -> WorktreeService.mergeWorktree(branchName). All correct.
  timestamp: 2026-03-20

- hypothesis: WorktreeRow/WorktreeSection emit wrong data
  evidence: WorktreeRow emits 'merge' event, WorktreeSection re-emits with full wt object, Timeline receives in handleWorktreeMerge. All correct.
  timestamp: 2026-03-20

## Evidence

- timestamp: 2026-03-20
  checked: Full IPC chain from UI to git command
  found: The merge command executed is `git merge wt/<id>` in the project root directory. This is structurally correct.
  implication: The git command itself is not wrong

- timestamp: 2026-03-20
  checked: simple-git merge parser behavior (node_modules/simple-git/dist/cjs/index.js lines 2781-3058)
  found: For "Already up to date" merge, git exits 0, simple-git parses output, finds no conflicts, returns normally (no throw). mergeWorktree returns {success: true}.
  implication: A no-op merge is indistinguishable from a real merge in the current code

- timestamp: 2026-03-20
  checked: mergeWorktree return value handling
  found: mergeWorktree discards the simple-git merge result (line 124: `await getGit().merge([branchName])` — return value unused). It only checks throw/no-throw. Does NOT inspect whether actual changes were merged.
  implication: An "Already up to date" merge returns {success: true} — same as a real merge

- timestamp: 2026-03-20
  checked: createWorktree and agent launch flow (useKickoff.ts lines 203-252)
  found: Worktree created with `git worktree add -b wt/<id> <path>`. Agent terminal opened with cwd set to worktree path. Agent runs in the worktree directory. Whether the agent commits is determined by agent behavior, not by AllUrBase code.
  implication: If agent only edits files without committing, worktree branch stays at same commit as main branch

- timestamp: 2026-03-20
  checked: WorktreeRow merge button visibility (WorktreeRow.vue line 17)
  found: Merge button only shows when worktree.status === 'done'. Status transitions are managed by renderer store.
  implication: User can only merge after agent completes, but "done" does not guarantee commits exist

## Resolution

root_cause: |
  **Primary bug (WorktreeService.ts line 120-146):** `mergeWorktree()` does not distinguish between a successful merge that incorporated changes and an "Already up to date" no-op merge. Both return `{success: true}`.

  When `git merge wt/xxx` runs and the worktree branch has NO new commits relative to the current branch, git outputs "Already up to date." and exits 0. simple-git does not throw. `mergeWorktree` returns `{success: true}`. The renderer shows the success toast and cleans up the worktree — but no changes were actually merged because there were none to merge.

  **Why the worktree branch would have no commits:** The agent (Claude Code, Cursor, etc.) runs in the worktree directory and edits files, but those edits remain as uncommitted working tree changes. The worktree branch pointer never advances past the commit where it was created (same commit as the main branch HEAD). When `git merge wt/xxx` runs, it's merging a branch that's at the exact same commit — "Already up to date."

  **The fix should address two things:**
  1. `mergeWorktree` should inspect the merge result (or pre-check with `git log`) to detect "Already up to date" and return a distinct status so the UI can inform the user
  2. Consider whether uncommitted worktree changes should be auto-committed before merge, or whether the UI should warn that there are uncommitted changes in the worktree

fix: (not applied — research only)
verification: (not verified — research only)
files_changed: []

---
status: diagnosed
trigger: "clicking Review Changes on a done worktree shows no changes to review toast instead of loading diffs"
created: 2026-03-20T00:00:00Z
updated: 2026-03-20T00:00:00Z
---

## Current Focus

hypothesis: getWorktreeDiff compares committed branch tips only; agent changes are uncommitted working-tree modifications, so the diff returns empty
test: traced full flow from handleWorktreeReview -> IPC -> WorktreeService.getWorktreeDiff
expecting: confirmed that git diff --name-only currentBranch...branchName only shows committed changes
next_action: return diagnosis

## Symptoms

expected: Clicking "Review Changes" on a done worktree loads diffs in ReviewView
actual: Shows "no changes to review" toast (neutral color, info icon)
errors: none — the toast is the handled "no files" path at Timeline.vue:329-336
reproduction: run agent in worktree, wait for done status, click "Review Changes"
started: since worktree diff review was wired in plan 02-05

## Eliminated

- hypothesis: IPC bridge signature mismatch
  evidence: preload worktreeGetDiff (line 143) passes { branchName } correctly, IPC handler destructures { branchName } and calls getWorktreeDiff(branchName) — types align
  timestamp: 2026-03-20

- hypothesis: review store not being populated correctly
  evidence: the code never reaches the review store population (lines 340-355) because diff.files.length === 0 causes early return at line 337
  timestamp: 2026-03-20

- hypothesis: branch name format mismatch between renderer and main
  evidence: wt.branch comes from WorktreeService.createWorktree return value (branch: "wt/TIMESTAMP-HASH"), stored verbatim in worktreesStore, passed verbatim to getWorktreeDiff — no transformation
  timestamp: 2026-03-20

## Evidence

- timestamp: 2026-03-20
  checked: WorktreeService.getWorktreeDiff (lines 172-194)
  found: Uses `git diff --name-only ${currentBranch}...${branchName}` which only compares committed content at branch tips
  implication: If agent doesn't commit changes to the worktree branch, both branch tips point to the same commit, and diff returns empty

- timestamp: 2026-03-20
  checked: WorktreeService.createWorktree (line 56)
  found: `git worktree add -b branch wtPath` creates worktree branch at current HEAD — same starting commit
  implication: Without new commits on the worktree branch, the branch tip equals the fork point, so three-dot diff returns nothing

- timestamp: 2026-03-20
  checked: useKickoff.ts agent command construction (lines 20-21, 55)
  found: Agent runs with `--dangerously-skip-permissions` and `--output-format stream-json` — these flags don't auto-commit; agent makes working-tree changes only
  implication: Agent file edits remain uncommitted in the worktree working directory, not committed to the branch

- timestamp: 2026-03-20
  checked: handleWorktreeReview (Timeline.vue lines 326-369)
  found: Secondary issue — original content fetched with gitGetFileAtRef('HEAD', filepath) uses main repo HEAD, not the merge base
  implication: Even if the primary bug is fixed, the original content in the diff viewer would be wrong if the main branch has moved since the worktree was created

## Resolution

root_cause: |
  getWorktreeDiff in WorktreeService.ts (line 179-182) uses `git diff --name-only currentBranch...branchName` which compares committed branch tips. The agent runs in the worktree directory and modifies files, but those changes remain as uncommitted working-tree modifications — they are NOT committed to the worktree branch. Since the worktree branch tip equals the fork point (both point to the same commit where the worktree was created), the three-dot diff returns zero files.

  Secondary issue: handleWorktreeReview (Timeline.vue line 343) fetches original content from 'HEAD' instead of the merge base, which would show wrong original content if the main branch has advanced since the worktree was created.

fix: |
  Primary fix (WorktreeService.ts getWorktreeDiff): Instead of (or in addition to) comparing branch tips, detect uncommitted changes in the worktree working directory. Options:

  Option A: Run `git diff --name-only HEAD` from within the worktree directory (using a separate SimpleGit instance pointed at the worktree path) to capture uncommitted changes. Combine with the branch-tip diff for committed changes.

  Option B: Before running the branch-tip diff, auto-commit all working-tree changes in the worktree directory (a "snapshot commit") so that the three-dot diff captures them. This is the cleanest approach since it also makes gitGetFileAtRef work correctly for the modified content.

  Option C: Use `git diff --name-only HEAD` in the worktree directory to get changed file list, then use `git diff HEAD -- <file>` to get patches. Skip the three-dot range entirely for the uncommitted case.

  Secondary fix (Timeline.vue handleWorktreeReview line 343): Change `gitGetFileAtRef('HEAD', filepath)` to use the merge base commit (e.g., `git merge-base currentBranch worktreeBranch`) as the ref for original content.

verification:
files_changed: []

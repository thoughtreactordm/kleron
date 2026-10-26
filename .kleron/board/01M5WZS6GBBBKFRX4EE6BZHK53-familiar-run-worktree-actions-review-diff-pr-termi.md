---
taskId: 01M5WZS6GBBBKFRX4EE6BZHK53
title: 'Familiar run worktree actions: review diff, PR, terminal, check out branch'
status: in-review
priority: medium
labels:
  - familiar
  - ui
workstream: WS31
workstreamId: WS31-15
dependsOn:
  - 01M5T1D6VJ0CTZXPKF05BC634Z
effort: high
order: 32
created: '2026-10-26T20:52:40.072Z'
updated: '2026-10-26T20:56:06.199Z'
---
**Goal:** Work with a Familiar run's branch from the Runs tab, the way agent worktrees offer Review and Preview. Follow-up to WS31-13, from the first real card run (PR #165).

The agent-worktree actions (`useWorktreeActions`) don't fit as they are. They assume one worktree per branch. Familiar shares one worktree per project, keeps a branch per card, and detaches the worktree between runs:
- Review reads changed files from the worktree folder, which may be on another card's branch.
- Merge and Discard remove the whole worktree, which would break Familiar for every card.
- The `git:*` IPC runs against the active repo, which may not be the mandate's project.

### Scope
- **Main:** `familiar:runWorkspace(runId)` returns the run's project, branch, base and worktree, whether the branch exists, what the worktree has checked out now, the changed files (`base..branch`, plus uncommitted files while the worktree holds the branch), and the branch's PR (`gh pr list --head`, quiet on failure).
- **Main:** `familiar:runDiff(runId)` returns each changed file's base and branch content, read from git so it doesn't depend on what the shared worktree has checked out.
- **Main:** `familiar:checkoutRunBranch(runId)` switches the mandate project's main checkout to the run's branch. It says why when git refuses (dirty checkout, branch held by the Familiar worktree mid-run).
- **Runs tab:** a Branch card on a run's detail view, with the branch and base, files changed, the worktree state, and these actions:
  - Review changes, in the review diff tabs.
  - Open PR, when one exists.
  - Open terminal in the Familiar worktree.
  - Check out branch in the main checkout.
- Every failure goes through `notifyError` with a remedy.

### Verify
- Unit tests for the workspace and diff readers against a real temp repo.
- `npm run lint && npm run typecheck`.
- GUI check: on the Prose card's done run, Review opens the diff, Open PR opens #165, and Check out switches the main checkout.

### Lifecycle
PR into `0-27-0/integration` (stacked on #164 until it merges). Push, then In Review.

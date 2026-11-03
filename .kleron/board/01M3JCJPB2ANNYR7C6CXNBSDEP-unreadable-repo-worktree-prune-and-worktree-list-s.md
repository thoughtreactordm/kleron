---
taskId: 01M3JCJPB2ANNYR7C6CXNBSDEP
title: >-
  Unreadable repo: worktree prune and worktree:list still log git errors on
  every project open
status: in-review
priority: low
labels:
  - bug
  - git
  - diagnostics
  - follow-up
triageKind: bug
order: 1
created: '2026-09-27T21:33:15.979Z'
updated: '2026-11-03T22:39:57.165Z'
---
Follow-up to PR 111 (`fix(git): report an unreadable repo once instead of flooding the log`). Found in prod-build QA on B2 (2026-09-27, test P1).

### Symptoms
PR 111 stops the 5 s git poll from flooding the log when git refuses a repo (e.g. "detected dubious ownership"). Two project-open paths skip that health check, so each project open or Retry still logs about 3 failures:
- `[TaskWorktreeService] prune on project open failed: GitError: fatal: detected dubious ownership…` (`src/main/services/TaskWorktreeService.ts:253`)
- `Error occurred in handler for 'worktree:list': GitError: fatal: detected dubious ownership…` (`src/main/ipc/worktreeHandlers.ts:13`), plus the renderer's `[worktrees] hydrate: worktreeList failed`.

Nothing user-facing breaks: the Git panel shows the right message and the poll stays quiet. It's log noise only.

### Evidence
B2 log, launched with `GIT_TEST_ASSUME_DIFFERENT_OWNER=1`: 6 `dubious ownership` lines after startup, flat over 30 s, and `git:repo-unreadable` = 1. One Retry at 21:11:43Z added exactly these three lines.

### Repro
1. Launch with `GIT_TEST_ASSUME_DIFFERENT_OWNER=1` and open any repo.
2. Count `dubious ownership` in `diagnostics.jsonl`, click Retry in the Git panel, count again.

### Acceptance
- [ ] Worktree prune on project open and `worktree:list` check the repo-health state from PR 111 first (or classify the failure with `classifyGitFailure`), and skip or log once instead of erroring.
- [ ] Project open and Retry on an unreadable repo add no new git error lines after the first report.

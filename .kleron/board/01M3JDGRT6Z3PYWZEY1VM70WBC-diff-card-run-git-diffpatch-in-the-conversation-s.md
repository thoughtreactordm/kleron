---
taskId: 01M3JDGRT6Z3PYWZEY1VM70WBC
title: >-
  Diff card: run git:diffPatch in the conversation's worktree and show a
  readable error when the base commit is missing
status: triage
priority: low
labels:
  - bug
  - git
  - chat
  - diff-card
  - follow-up
triageKind: bug
order: 5
created: '2026-09-27T21:49:41.555Z'
updated: '2026-09-27T21:49:41.555Z'
---
Split from `01M3HZE76TWMAZ5EP1R0F18WPA` (agent worktree created in the wrong repo folder). #111 fixed that card's cause, a stale workspace mirror after a project switch. These two hardening items remain.

### Background
In the 0.23.2 prod build, a chat worktree was created in the wrong repo's folder. The diff card then ran `git diff --stat=4096 <base sha>` from a repo that doesn't have that commit, and failed:

```
Error occurred in handler for 'git:diffPatch': GitError: fatal: bad object e35b24a9cdd30e7269320bfc06107ea1b768f44c
[diff-card] failed to capture diff
```

The card rendered nothing and gave no explanation. With #111 the worktree lands in the right repo, so this no longer happens in that scenario. The diff card still depends on the cwd being right, and it still fails silently whenever the base commit can't be found (deleted worktree, rewritten history, a different repo).

### Acceptance
- [ ] `git:diffPatch` runs with cwd set to the conversation's worktree (or the repo that owns the base SHA), not the active project.
- [ ] When the base commit is missing, the diff card shows a short readable message instead of failing silently.

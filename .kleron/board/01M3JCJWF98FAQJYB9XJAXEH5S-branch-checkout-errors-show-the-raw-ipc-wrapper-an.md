---
taskId: 01M3JCJWF98FAQJYB9XJAXEH5S
title: >-
  Branch checkout errors show the raw IPC wrapper, and the picker offers
  branches held by another worktree
status: in-progress
priority: low
labels:
  - git
  - ux
  - branch-picker
  - follow-up
triageKind: suggestion
workstream: WS26
workstreamId: WS26-10
order: 3
created: '2026-09-27T21:33:22.254Z'
updated: '2026-11-29T20:32:11.063Z'
---
Follow-up to PR 111. Found in prod-build QA on B2 (2026-09-27, test P3).

### What happens
Branch picker: choose `feature/in-worktree` (checked out in another worktree), then Continue on the uncommitted-changes confirm. The toast reads:

> Checkout failed
> Error invoking remote method 'git:checkoutBranch': Error: fatal: 'feature/in-worktree' is already used by worktree at 'C:/Temp/kleron-qa/scratch-repo-wt'

Git's refusal is correct. Two things could be better:
1. **Toast text.** Electron's `Error invoking remote method '…': Error:` prefix leaks into the UI. Only the part after `fatal:` means anything to a user. Strip the wrapper, probably in one shared place for IPC errors shown in toasts rather than per call site.
2. **Picker.** The picker knows a branch is held by a worktree (`git branch` marks it `+`, and PR 111 now strips that marker). It could grey the branch out or label it "in worktree at …" instead of letting the user pick it and then fail. It could offer "Open that worktree" instead.

### Where
- `git:checkoutBranch`: `src/main/ipc/gitHandlers.ts` (handler), `src/preload/index.ts:204`
- Picker list: `src/renderer/src/components/picker/PickerBranchesSection.vue`

### Acceptance
- [ ] Checkout failure toasts show git's message without the IPC wrapper.
- [ ] Branches held by another worktree are marked and can't start a checkout that git will refuse.

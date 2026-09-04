---
taskId: 01M1PD2FWTS8C6QDTKFYH0Z10A
title: Git panel branch/worktree mini-picker
status: in-review
priority: medium
labels:
  - git
  - panel
  - picker
workstream: WS19
workstreamId: WS19-7
dependsOn:
  - 01M1PD1YXPX1VSKPP2QK07FTMB
  - 01M1PD1DS68A8TGCG5VEM7G6GT
order: 3
created: '2026-09-04T14:27:27.769Z'
updated: '2026-09-04T17:08:09.416Z'
---
A compact switcher in the Git panel's header toolbar so you never have to reach for the top bar mid-git-session.

## Scope — deliberately narrow

Switches **branch and worktree only**. Repo switching stays the top-bar Picker's job: one control per concern, no duplicated repo list to maintain in two places.

- Current branch label + dropdown
- Checkout branch · Create branch…
- Switch worktree (named + agent-created)

Reuse the Picker's Branches and Worktrees section components rather than reimplementing them — the two controls should not drift.

Drives the **same** global active-repo state as the Picker. There is only ever one notion of "active".

## Verify

Switching branch from the panel updates the Picker trigger, and vice versa. Worktree switch retargets the panel. `npm run lint && npm run typecheck`.

Spec §6 — `.kleron/wiki/spec-workspaces.md`

---
taskId: 01M1PD4KMVEXMXSJP40S2F84QK
title: Agent and terminal cwd scoping
status: in-review
priority: medium
labels:
  - workspace
  - chat
  - terminal
  - settings
workstream: WS19
workstreamId: WS19-14
dependsOn:
  - 01M1PD4CBH397D3JK8PXYMX00Z
order: 1
created: '2026-09-04T14:28:37.146Z'
updated: '2026-09-04T23:10:15.978Z'
---
Give chat and terminals a working directory that is stable under a Picker switch.

## Chat

- Each conversation **pins a working directory at creation**, defaulting to the active repo at that moment.
- The composer shows it; it is overridable per conversation.
- A Picker switch mid-session **must never redirect a running agent**. This is the whole point of the rule.
- Aligns with the existing worktree binding path — `TaskWorktreeService` already gives a conversation a directory that isn't the project root.

## Terminals

- New terminals open in the active repo.
- Each tab carries a small folder indicator that can retarget it **before use**; once a shell is running its cwd is pinned.

## Settings

`chat.defaultCwd` and `terminal.defaultCwd`, both `'activeRepo' | 'pmRoot'`, default `'activeRepo'`. Schema first, then the Chat and Terminal settings tabs.

**File-overlap caution:** touches `src/shared/settings/schema.ts`. Serialize against WS19-2 and any other card adding a settings key.

## Verify

A conversation started against folder B still executes in B after the Picker switches to A. A running terminal's cwd does not move on a Picker switch. `npm run lint && npm run typecheck`.

Spec §7, §8 — `.kleron/wiki/spec-workspaces.md`

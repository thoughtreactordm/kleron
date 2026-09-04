---
taskId: 01M1PD4CBH397D3JK8PXYMX00Z
title: 'Active-repo plumbing: getGit() re-points, worktree-as-active-repo'
status: in-progress
priority: high
labels:
  - git
  - workspace
  - picker
workstream: WS19
workstreamId: WS19-13
dependsOn:
  - 01M1PD2Z2FD5VCNHHB97P7EYQG
  - 01M1PD1DS68A8TGCG5VEM7G6GT
  - 01M1PD2FWTS8C6QDTKFYH0Z10A
effort: high
order: 0
created: '2026-09-04T14:28:29.680Z'
updated: '2026-09-04T22:05:42.174Z'
---
Make "active repo" a real, switchable thing. This is what turns the Picker from a single-root branch menu into the workspace's context switch.

## Work

- `getGit()` resolves through `getActiveRepoPath()`. **All 29 git IPC channels keep their current ambient-root signature** — this is the payoff for pinning git to one repo rather than stacking.
- `workspace:setActiveRepo(ActiveRepo)` re-points and broadcasts; the renderer git store clears and re-`refresh()`es on the broadcast rather than on `appStore.currentProject`.
- Picker folder rows and the WS19-7 mini-picker both drive this **same** state — there must be exactly one notion of "active".
- **Worktree as active repo**: selecting a worktree sets `{ kind: 'worktree', folderId, path, branch }`. The Explorer retargets, new agents/terminals default there, the Git panel follows. Crucially it does **not** get added to `folders` and the workspace file is unchanged — worktrees are transient agent sandboxes, reversible in one click.
- `worktrees.records` and `worktree:list` need the owning folder threaded, since they are keyed by project path today.

## Verify

Switching active repo re-points the Git panel, Explorer and branch display together. Selecting an agent-created worktree makes it active without mutating `folders`; the workspace file is untouched. Switching back restores the folder. `npm run lint && npm run typecheck`.

Spec §3, §4, §6 — `.kleron/wiki/spec-workspaces.md`

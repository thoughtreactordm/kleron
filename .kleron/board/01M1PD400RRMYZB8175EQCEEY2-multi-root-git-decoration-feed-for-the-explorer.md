---
taskId: 01M1PD400RRMYZB8175EQCEEY2
title: Multi-root git decoration feed for the Explorer
status: in-review
priority: medium
labels:
  - git
  - explorer
  - workspace
workstream: WS19
workstreamId: WS19-12
dependsOn:
  - 01M1PD3FCE482302MTNX2R5GNM
  - 01M1PD0WKJJ51WB3EEA0PAWDC4
order: 1
created: '2026-09-04T14:28:17.047Z'
updated: '2026-09-04T22:05:38.890Z'
---
Git is pinned to one active repo, so non-active roots would have no status data and their trees would render undecorated. This card exists purely to keep every root coloured and dimmed, without making the Git panel plural.

## Work

- New channel `git:statusesForRoots(roots: string[])` → `Record<rootPath, FileStatusEntry[]>`, driven by the shared git poll timer from WS19-10. Cheap `git status` only — no log, no branches, no ahead/behind.
- Git store gains `statusesByRoot: Map<rootPath, RootStatus>`.
- `getFileStatus(absolutePath)` **loses its `projectRoot` parameter** and resolves the owning root itself. Update `FileTreeNode.vue`'s `gitColorClass` accordingly.
- Each `RootStatus` carries the ignored-prefix array from WS19-1 so ignored resolution stays a prefix test per root.

Deliberately **not** a step toward a stacked multi-repo Git panel — that was considered and rejected. This feed is decoration only.

**File-overlap caution:** touches `src/main/ipc/` and `src/shared/`. Serialize against WS19-8/9/10/15.

## Verify

Two roots, changes in both: both trees show correct colours and ignored dimming simultaneously, while the Git panel still shows only the active repo. `npm run lint && npm run typecheck`.

Spec §5 — `.kleron/wiki/spec-workspaces.md`

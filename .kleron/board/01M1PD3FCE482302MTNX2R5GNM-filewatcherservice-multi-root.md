---
taskId: 01M1PD3FCE482302MTNX2R5GNM
title: FileWatcherService multi-root
status: in-progress
priority: medium
labels:
  - workspace
  - main
workstream: WS19
workstreamId: WS19-10
dependsOn:
  - 01M1PD2Z2FD5VCNHHB97P7EYQG
order: 0
created: '2026-09-04T14:28:00.013Z'
updated: '2026-09-04T18:27:41.569Z'
---
`FileWatcherService` holds one chokidar watcher, one `.git` watcher and one 5-second `gitPollTimer`, and `start(projectPath)` calls `stop()` first — so it can only ever watch one root.

## Work

- `start(roots: string[])`: a `Map<rootPath, { watcher, gitWatcher }>` instead of two singletons. Adding or removing a folder adds/removes one entry rather than tearing everything down.
- Keep **one** shared git poll timer across all roots — N timers is waste.
- `fs:changed` and `git:changed` broadcasts gain the owning root so the renderer can invalidate per-root state (`refreshDir` becomes root-keyed in WS19-11).
- `createProjectIgnore()` is per-root.

## Explicitly unchanged

The four PM watchers — kanban, workstream, wiki, loop — stay **singletons on the PM root**. That is the whole point of the primary-root bet; do not make them plural.

**File-overlap caution:** touches `src/main/ipc/` and `src/shared/`. Serialize against WS19-8/9/12/15.

## Verify

Two roots, edits in both, both trees refresh. Removing a folder stops only its watcher. No duplicate `git:changed` storms. `npm run lint && npm run typecheck`.

Spec §3, §5 — `.kleron/wiki/spec-workspaces.md`

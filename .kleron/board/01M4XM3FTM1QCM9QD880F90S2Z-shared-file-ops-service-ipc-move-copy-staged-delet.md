---
taskId: 01M4XM3FTM1QCM9QD880F90S2Z
title: 'Shared file-ops service + IPC (move, copy, staged delete)'
status: backlog
priority: high
labels:
  - explorer
  - main-process
workstream: WS29
workstreamId: WS29-2
order: 150
created: '2026-10-14T16:32:06.995Z'
updated: '2026-10-14T16:32:06.995Z'
---
Spec: [[spec-explorer-overhaul]] (D3, D9).

Lift the move/trash/collision core out of `src/main/services/ProseConfigService.ts` (`move` ~L216, `trash` ~L263, collision errors ~L800) into a shared main-process file-ops service. ProseConfigService keeps its `prose.json` bookkeeping and link rewriting, layered on top. Prose behaviour must not change.

New IPC (preload bridge + shared types), all bounded by `isRealPathWithinRoot`:
- `fs:move(sources[], targetDir, { onCollision })`: multi-source; rejects a move into itself; handles case-only renames; **rejects cross-root moves**.
- `fs:copy(sources[], targetDir, { onCollision })`: works across roots, and from absolute external paths (for OS drop-in).
- Collision policy: `'fail'` returns the conflicting names, so the renderer can prompt Replace / Keep both / Skip. `'keepBoth'` reuses the `fs:duplicate` suffix naming.
- Staged delete: `fs:stageDelete(paths[])` → `stageId` moves the paths into `userData/explorer-trash/<stageId>/` and records their origins. `fs:restoreStaged(stageId)` moves them back, failing on collisions. `fs:flushStaged(stageId)` sends them to `shell.trashItem`. Flush everything pending on `before-quit`, and sweep leftovers on startup by sending them to the OS trash.
- Errors are actionable strings for `notifyError`.

Keep this code electron-free where tests reach it (see the Vitest no-electron-stub memory). Inject `shell`.

Tests: move, collision, case-only rename, cross-root reject, stage/restore/flush.

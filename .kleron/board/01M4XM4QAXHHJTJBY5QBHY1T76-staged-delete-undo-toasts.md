---
taskId: 01M4XM4QAXHHJTJBY5QBHY1T76
title: Staged delete + undo toasts
status: backlog
priority: medium
labels:
  - explorer
  - safety
workstream: WS29
workstreamId: WS29-9
dependsOn:
  - 01M4XM3FTM1QCM9QD880F90S2Z
  - 01M4XM4D4PZJM8TASQZQ943SD9
order: 157
created: '2026-10-14T16:32:47.451Z'
updated: '2026-10-14T16:32:47.451Z'
---
Spec: [[spec-explorer-overhaul]] (D9, D12).

- Explorer Delete (menu, key, multi-select) → `fs:stageDelete`. Remove the Explorer's use of `rmSync` (`fs:deleteFile`/`fs:deleteDir` stay only if other callers need them; audit those callers).
- Toast: "Deleted N items" with **Undo**, lasting `explorer.deleteUndoSeconds` (default ~8s, lite). Undo → `fs:restoreStaged`. On toast dismiss or expiry → `fs:flushStaged` (to the OS trash).
- `explorer.confirmDelete` (default false) adds a confirm modal first, for users who want it.
- Close editor tabs for deleted files (don't reopen them on undo). If an open tab has unsaved changes, confirm before deleting.
- Rename and move success toasts get Undo too (the reverse op), with one shared helper for undo toasts.
- Settings keys go in the schema, metadata (`tier`) and the Explorer settings tab.

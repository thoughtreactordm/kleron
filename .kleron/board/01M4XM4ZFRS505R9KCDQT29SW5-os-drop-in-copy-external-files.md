---
taskId: 01M4XM4ZFRS505R9KCDQT29SW5
title: OS drop-in (copy external files)
status: in-review
priority: low
labels:
  - explorer
  - dnd
workstream: WS29
workstreamId: WS29-11
dependsOn:
  - 01M4XM3FTM1QCM9QD880F90S2Z
  - 01M4XM42HE2T9S4VR0NWZS8DC4
  - 01M4XM4JEX4PVNWXQB48DQG3PD
order: 10
created: '2026-10-14T16:32:55.798Z'
updated: '2026-10-22T16:51:54.656Z'
---
Spec: [[spec-explorer-overhaul]] (D8).

- Drop files or folders from the OS file manager onto a tree folder or root header → `fs:copy` into that folder. Get absolute paths via `webUtils.getPathForFile` in preload; `File.path` is gone in modern Electron.
- Highlight the drop target while dragging; distinguish external drags (`dataTransfer.types` includes `Files`) from internal moves.
- Collisions use the shared Replace / Keep both / Skip prompt. Show a progress toast for large folders and a success toast with Reveal.
- Must not regress image drag/paste into chat or Prose (WS10/WS27 handlers).

Sequence after the drag-and-drop move card, because both touch the tree's drop handlers.

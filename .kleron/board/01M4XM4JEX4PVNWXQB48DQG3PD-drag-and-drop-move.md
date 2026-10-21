---
taskId: 01M4XM4JEX4PVNWXQB48DQG3PD
title: Drag and drop move
status: in-review
priority: medium
labels:
  - explorer
  - dnd
workstream: WS29
workstreamId: WS29-8
dependsOn:
  - 01M4XM3FTM1QCM9QD880F90S2Z
  - 01M4XM4D4PZJM8TASQZQ943SD9
order: 9
created: '2026-10-14T16:32:42.459Z'
updated: '2026-10-21T20:00:28.692Z'
---
Spec: [[spec-explorer-overhaul]] (D8, D12).

- Drag one item, or the current multi-selection, onto a folder or a root header to move it (`dropZones: ['into']`). Dropping on a file targets that file's parent folder. Show a drop highlight, and hover-expand collapsed folders after a short delay.
- Calls `fs:move`. On collision, prompt (UModal) **Replace / Keep both / Skip**, applying to all.
- **Cross-root drops are blocked**: no-drop cursor and a toast ("Moving between workspace folders isn't supported, so copy and paste instead").
- Rebase open editor tabs (code store) and expanded keys to the new paths; refresh source and target listings.
- Success toast with **Undo** (a reverse `fs:move`).
- Drag-to-chat must keep working (the context-card MIME is still set). Dropping onto the tree itself must not create a chat card.

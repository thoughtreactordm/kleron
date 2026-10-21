---
taskId: 01M4XM4VG4Q4MNNK4MTNXXQXZ1
title: File clipboard + copy path + reveal
status: in-review
priority: low
labels:
  - explorer
workstream: WS29
workstreamId: WS29-10
dependsOn:
  - 01M4XM3FTM1QCM9QD880F90S2Z
  - 01M4XM4D4PZJM8TASQZQ943SD9
order: 10
created: '2026-10-14T16:32:51.714Z'
updated: '2026-10-21T20:00:29.642Z'
---
Spec: [[spec-explorer-overhaul]] (D10).

- An in-app file clipboard (renderer state, not the OS clipboard) holding paths plus a `cut | copy` mode. Cut items render dimmed until pasted.
- Ctrl/Cmd+X, C and V while the tree has focus, plus Cut / Copy / Paste context menu items (Paste goes into the selected folder, or a file's parent).
- Paste copy → `fs:copy` (works across roots). Paste cut → `fs:move`, **blocked across roots** with the same toast as drag. Collisions use the shared prompt.
- Context menu: **Copy Path**, **Copy Relative Path** (relative to the item's root), and **Reveal in File Manager** (`shell.showItemInFolder` via IPC; label it per platform: Finder / Explorer / File Manager).
- Multi-select aware.

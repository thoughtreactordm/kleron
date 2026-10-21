---
taskId: 01M4XM48FCPT9M1AKEX1YB5ATT
title: Uniform root headers + root hover toolbar
status: in-review
priority: medium
labels:
  - explorer
  - ui
workstream: WS29
workstreamId: WS29-6
dependsOn:
  - 01M4XM42HE2T9S4VR0NWZS8DC4
order: 7
created: '2026-10-14T16:32:32.234Z'
updated: '2026-10-21T19:54:07.952Z'
---
Spec: [[spec-explorer-overhaul]] (D4).

- Every root header gets the same hover cluster (`xs` ghost UButtons with tooltips): **New File**, **New Folder**, **Refresh**, **Collapse All**, and **X** (remove from workspace) when removable. For the PM root and worktree roots, the X slot is reserved (invisible placeholder) so every header has the same height. Today the top root is shorter because it has no X (`FileTreeRoot.vue:42`).
- New File/Folder start inline create at the root of that folder (reusing the tree's `edit` slot) and expand the root if it's collapsed.
- Single-root mode (no headers): the same cluster sits in the panel header next to Add Folder and Toggle Ignored.
- Palette and shortcuts: `explorer:new-file`, `explorer:new-folder`, `explorer:collapse-all`, `explorer:refresh`. When focus is in the tree, they act on the selected node's folder; otherwise on the active repo root.
- Keep the right-click-on-empty-space root menu.

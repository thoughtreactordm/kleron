---
taskId: 01M4XM42HE2T9S4VR0NWZS8DC4
title: Rebuild the Explorer on the shared tree (parity)
status: in-review
priority: high
labels:
  - explorer
  - refactor
workstream: WS29
workstreamId: WS29-5
dependsOn:
  - 01M4XM3999AK8MDMZACRMW4FED
  - 01M4XM3NMKXDV86NZY5TKP3DJ9
order: 4
created: '2026-10-14T16:32:26.156Z'
updated: '2026-10-22T16:51:49.905Z'
---
Spec: [[spec-explorer-overhaul]] (D2).

Replace the hand-rolled `FileTreeNode.vue` (784 lines) and most of `FileTreeRoot.vue` with the shared UTree file tree (WS29-3). This is a **parity card**: no new features, so later cards land on a clean base.

Must keep:
- Multi-root sections (`displayRoots`, including the active worktree root), with the flat no-header layout in single-root mode; the unavailable-root badge; per-root collapse.
- Lazy directory loading plus the `onFsChanged` watcher refresh.
- Git status colouring, ignored dimming, and `explorer.hideIgnoredFiles`.
- File and folder icons, the single-click preview / double-click pinned open semantics, and drag-to-chat (`CONTEXT_CARD_MIME`).
- Every existing context menu item (Pin to Chat/Prose, Open External, New File/Folder, Rename, Duplicate, Delete, artifact actions) and inline create/rename via the `edit` slot.

Delete `FileTreeNode.vue` when done. The Explorer should look and behave the same as before. Row styling comes from Nuxt UI (`ui` prop and theme tokens), not scoped CSS.

The user verifies in their dev instance on the main checkout.

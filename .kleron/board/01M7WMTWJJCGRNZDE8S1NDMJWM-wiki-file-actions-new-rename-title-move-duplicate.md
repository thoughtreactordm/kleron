---
taskId: 01M7WMTWJJCGRNZDE8S1NDMJWM
title: 'Wiki file actions: new, rename title, move, duplicate, favorite, reveal, trash'
status: backlog
priority: medium
labels:
  - p1
workstream: WS36
workstreamId: WS36-5
dependsOn:
  - 01M7WMTG6NMDK846KTWCK56DYV
order: 5
created: '2026-11-20T14:12:44.752Z'
updated: '2026-11-20T14:12:44.752Z'
---
Spec: [[spec-wiki-absorbs-prose]] (P1.5, D3).

- Add a right-click menu in the navigator tree with **New doc**, **New folder**, **Rename**, **Move**, **Duplicate**, **Favorite**, **Reveal in Explorer**, and **Delete** (to the OS trash, with a confirm). Use `UContextMenu` and follow the house menu patterns.
- **Rename changes the title only.** The filename stays put. Warn, without blocking, when another vault doc already has that title. For inline rename from a menu, prevent the close auto-focus.
- Delete wires up the existing `wiki:delete`. Move and duplicate reuse `shared/fileOps` and `ProseConfigService` ops, not new ones.
- Every action reports failures with `notifyError`.

**Depends on:** WS36-2, and WS36-4 for title semantics.

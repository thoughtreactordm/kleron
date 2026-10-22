---
taskId: 01M4XM4D4PZJM8TASQZQ943SD9
title: 'Selection, keyboard nav, multi-select'
status: in-review
priority: medium
labels:
  - explorer
  - keyboard
workstream: WS29
workstreamId: WS29-7
dependsOn:
  - 01M4XM42HE2T9S4VR0NWZS8DC4
order: 6
created: '2026-10-14T16:32:37.012Z'
updated: '2026-10-22T16:51:51.406Z'
---
Spec: [[spec-explorer-overhaul]] (D11).

- Turn on the shared tree's `multiple` selection, with a single selection model across all roots.
- Keys (only while the Explorer tree has focus, so they don't clash with the editor or chat): arrows navigate; Left/Right collapse and expand or move to the parent; **Enter** opens pinned; **Space** previews; **F2** renames; **Delete** removes (wired to staged delete once that card lands; until then, the existing delete behind a confirm); Ctrl/Cmd+click toggles; Shift+click and Shift+arrows extend the range; Ctrl/Cmd+A selects visible items.
- Multi-select context menu: for a multi-selection, show only the actions that apply to all items (Delete N items, Pin N to Chat, Copy Paths).
- Clicking a file selects it and keeps today's preview/pin open semantics.
- Register the shortcuts in `src/shared/shortcuts.ts` with an Explorer scope, and list them in the shortcuts UI.

---
taskId: 01M4XSX727GJR5VZQ1VDPXEEEV
title: 'Card slideout: read view with quick-edit chips; Edit swaps in the form'
status: in-progress
priority: high
labels:
  - kanban
  - ux
  - 0.26.x
workstream: WS30
workstreamId: WS30-5
dependsOn:
  - 01M4XSWQZK9MZJGGPABYSTSGSP
effort: high
order: 128
created: '2026-10-14T18:13:32.869Z'
updated: '2026-10-22T15:58:58.577Z'
---
**Goal:** Opening a card shows the card itself (properties + rendered body), not an edit form. Spec: [[spec-kanban-upgrades]] §7 A6 (decision P1).

### Current
`KanbanPanel.vue:146-165` always renders `KanbanCardEditor` in the side panel: a form with UInput title, USelectMenu status/priority/workstream/deps/agent/effort, UInputTags labels, and a body region toggling Edit/Preview (`KanbanCardEditor.vue:216-242`). There is no read-only view.

### Scope
- New `KanbanCardView` component (default mode):
  - Header: title + **Edit** button.
  - Property row: status, priority, workstreamId, labels, agent/effort shown as badges. **Clicking a chip opens the same `USelectMenu`** and saves immediately (Linear-style quick edit). Dependencies shown as links to the depended-on cards.
  - Read-only meta (ID, created, updated) is subdued.
  - Body: `MarkdownViewer`, the full height.
  - Footer: Open file · Pin to chat · ⋯ (the shared card actions from the context-menu card).
  - Leave a slot or space under the property row for the future parent-ticket strip (0.27.0, Part B).
- **Edit** swaps in the existing `KanbanCardEditor`. Remove its Preview toggle, since the read view replaces it. Save/Discard returns to the read view; dirty-state guard on close.
- Reuse the existing select item builders from the editor. Don't duplicate them.
- Nuxt UI primitives only (UBadge, USelectMenu, UButton); no scoped CSS.

### Verify
- Click a card: the read view shows the rendered markdown. Change status via the chip: the card moves without entering Edit.
- Edit → change body → Save: back to the read view with the new content. Discard works, and the dirty guard fires.
- `npm run lint && npm run typecheck`

### Lifecycle
0.26.x patch. Push → in-review.

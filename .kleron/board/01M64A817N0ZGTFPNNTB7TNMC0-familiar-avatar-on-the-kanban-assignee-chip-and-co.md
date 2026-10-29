---
taskId: 01M64A817N0ZGTFPNNTB7TNMC0
title: Familiar avatar on the kanban assignee chip and compact title icon
status: in-review
priority: low
labels:
  - familiar
  - ui
  - avatar
  - kanban
workstream: WS31
workstreamId: WS31-51
dependsOn:
  - 01M648N2FKW5972NSDCBD240WH
order: 0
created: '2026-10-29T17:10:12.979Z'
updated: '2026-10-29T18:13:22.640Z'
---
**Goal:** A card assigned to Familiar shows Familiar's saved look, not the generic worktree icon. Spec: [[spec-familiar-avatar]] §10 (Surfaces). This was split off from WS31-50.

### Context
- WS31-50 shipped the picker and the saved look. `useFamiliarStore().look` is the saved look or the default, and `FamiliarAvatar.vue` defaults its `look` to it.
- `KanbanCard.vue`:
  - The Familiar assignee chip (WS31-12) is a `UBadge` whose leading icon is `worktreeBadge.icon`. The icon spins while the run is running, and the badge colour and label carry the run state.
  - Compact density shows the same badge as a title-row icon.
- The chip's icon carries the run state, so swapping in the avatar needs a run state → expression mapping. That is why it wasn't folded into WS31-50.

### Scope
- Map the card's latest Familiar run state (`familiar.latestRunForCard`) to an expression:
  - queued or running → working
  - waiting for approval or parked → needs
  - done → done
  - failed → failed
  - none → idle
- Render `<FamiliarAvatar :size="16" />` in the badge's `#leading` slot, and in the compact title row. Keep the label and colour.
- Drop the spinner on Familiar cards: the working face's peek is the motion.
- Non-Familiar worktree badges stay as they are.

### Verify
- The chip and the compact icon change when the look is saved, in light and dark.
- 16px midnight fur stays legible (spec §6.3 weak spot).
- Reduced motion stops the peek.
- `npm run lint && npm run typecheck` pass.

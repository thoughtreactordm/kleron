---
taskId: 01M5T1CXFM7FTZZ8MCJGB0XX52
title: 'Board: assign a card to Familiar and show its assignee chip'
status: in-progress
priority: medium
labels:
  - familiar
  - kanban
  - ui
workstream: WS31
workstreamId: WS31-12
dependsOn:
  - 01M5T1BBW99CJYJ547XQG0TFP3
effort: medium
order: 124
created: '2026-10-25T17:23:11.474Z'
updated: '2026-10-26T17:33:50.401Z'
---
**Goal:** Let you hand a card to Familiar from the board and see its state on the card. This is the P1 trigger. Spec: [[spec-familiar]] §3 (Goal), §13 Q5, §12 P1 acceptance.

### Scope
- **Assign to Familiar:** add the action to `KanbanCardPopover` (reuse it; don't build a thin dropdown, see [[reuse-kanban-card-popover]]).
  - It only shows when `familiar.enabled` is on and the card's project has an active mandate. Otherwise it's disabled, with a tooltip saying why.
  - Unassign is there too.
- **Model the assignment** on the existing card↔conversation binding, so Familiar is an assignee the same way a chat is. Don't add a card field or a label (Q5).
- **Assignee chip:** "<name> · queued / running / parked / waiting approval", driven by run state over the `familiar:*` broadcast. Build it with Nuxt UI `UBadge` and semantic utilities ([[nuxt-ui-no-scoped-css]]), with no left accent stripe ([[no-left-accent-borders]]).
- **Command palette:** add "Familiar: Assign card…" (standing policy: ship palette entries with the feature).
- Assigning starts nothing by itself until the RunEngine card lands. The RunEngine subscribes to the assignment.

### Verify
- Assigning and unassigning updates the binding and the chip, and survives a reload.
- The action is hidden or disabled when Familiar is off or the project has no active mandate.
- `npm run lint && npm run typecheck`. GUI check in your dev instance ([[runs-app-from-main-checkout]]).

### Lifecycle / sign-off
PR into `0-27-0/integration`. Push, then In Review.

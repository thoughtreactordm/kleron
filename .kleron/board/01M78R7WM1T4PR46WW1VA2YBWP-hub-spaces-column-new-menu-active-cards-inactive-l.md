---
taskId: 01M78R7WM1T4PR46WW1VA2YBWP
title: 'Hub Spaces column: New menu, active cards, inactive list'
status: todo
priority: medium
labels:
  - p1
workstream: WS35
workstreamId: WS35-3
dependsOn:
  - 01M78R7DQTHEAS2R47T94CDE2C
  - 01M78R7N2280FYERKW5A04XJ0S
order: 64
created: '2026-11-12T20:47:27.872Z'
updated: '2026-11-12T20:47:27.872Z'
---
Spec: [[spec-hub]] (H3, H4, H5, Layout). Mockups: `docs/plans/hub-layouts/` (A's structure).

The Hub's left column, about 300px wide, titled **Spaces**.

## Scope
- A **New** split-button with New project, Open folder, and Open workspace (Advanced only, WS19). Add Detached Space is P4: leave it out, not disabled.
- **Active** cards for live spaces. In P1 that is only the current one. Each card has at most three lines: name with a status dot; location and branch (`Local · main`); what's running. The card that needs you gets a faint amber border tint. No left accent stripes.
- **Inactive** list: compact rows with a filter input. No cap.
- Per-space actions, in a right-click and overflow menu: Open, Pin/Unpin, Rename, Remove from Spaces (never deletes files), Reveal folder.
- Clicking an inactive row opens that space. In P1 that is a normal project switch.
- Pinned spaces are visibly marked, and their order can be changed here (it feeds `pinOrder`, which sets the strip slots).
- Use `UButton`, `UDropdownMenu`, `UContextMenu` (wrap the trigger from outside; see the memory note on nested triggers), `UInput`, `UChip`. No scoped CSS.

## Done when
- Every action round-trips through the registry IPC and survives a restart.
- The empty state (no spaces yet) has a clear call to action.
- Lint and typecheck pass.

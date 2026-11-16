---
taskId: 01M78R7WM1T4PR46WW1VA2YBWP
title: 'Hub Spaces column: wire to the registry, add space actions'
status: in-review
priority: medium
labels:
  - p1
workstream: WS35
workstreamId: WS35-3
dependsOn:
  - 01M78R7DQTHEAS2R47T94CDE2C
  - 01M78R7N2280FYERKW5A04XJ0S
order: 2
created: '2026-11-12T20:47:27.872Z'
updated: '2026-11-14T05:05:53.471Z'
---
Spec: [[spec-hub]] (H3, H4, H5, Layout). Mockups: `docs/plans/hub-layouts/` (A's structure).

The proof's `HubSpacesColumn.vue` already has the shape: a New split-button, Active cards (three lines, status dot, `Local · branch`, activity line, amber `border-warning/40` tint when it needs you, a "Last" badge), and an Inactive list with a filter. It runs on mock spaces plus raw recents. This card puts it on the registry and adds what's missing.

## Scope
- **Data.** Replace the mock spaces and the direct `storeGet('recentProjects')` read with the registry (WS35-1). Rows are keyed by space id, not path. Clicking an inactive row opens that space (in P1, a normal project switch).
- **New menu.** Keep New project, Open folder, and Open workspace (Advanced only, WS19). Remove the disabled "Add Detached Space…" item: it's P4, so leave it out rather than showing it disabled.
- **Per-space actions** (not in the proof): a right-click and overflow menu with Open, Pin/Unpin, Rename, Remove from Spaces (never deletes files), Reveal folder. Use `UContextMenu`, and wrap the trigger from outside (see the nested-triggers memory note).
- **Pins.** Pinned spaces are visibly marked, and their order can be changed here. It feeds `pinOrder`, which sets the strip slots. Today pinning exists only in the peek.
- **Empty state.** Replace the "Nothing here yet" text with a clear call to action.
- Keep the proof's components (`SpaceMark` for marks, `orderStrip` for the Active order). No scoped CSS.

## Done when
- Every action round-trips through the registry IPC and survives a restart.
- No mock spaces remain in the column.
- Lint and typecheck pass.

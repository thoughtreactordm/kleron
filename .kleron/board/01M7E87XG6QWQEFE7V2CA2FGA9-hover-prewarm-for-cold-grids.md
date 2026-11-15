---
taskId: 01M7E87XG6QWQEFE7V2CA2FGA9
title: Hover prewarm for cold grids
status: todo
priority: medium
labels:
  - p2
workstream: WS35
workstreamId: WS35-20
dependsOn:
  - 01M7DXAYCPHN4NFG5BC0983ZPX
order: 73
created: '2026-11-15T00:03:18.148Z'
updated: '2026-11-15T00:03:18.148Z'
---
Spec: [[spec-hub]] (H22, the prewarm half). Split from WS35-13, which shipped the cold-return veil.

When a tile's hover peek opens (strip, or the Hub's folded column; `SpaceTile` emits `peek`), start rebuilding that space's grid so most clicks find it warm. A prewarm may evict another warm grid. If the click never comes, the grid stays in the warm set.

## Why it was split
A grid built for a space that isn't shown mounts its panels against the **shown** space's store views (`spaceSlots.field()` follows `shownSpaceId`), so their mount-time effects write into the wrong space:
- `TerminalPanel` onMounted: `ensureGroup` / `setActiveGroup`
- `EditorPanel` onMounted: `ensureInstance` / `setActiveInstance`
- `ProsePanel` registers the global selection provider
- `restoreLiveLayout` writes `chatZoneConvId`, `autoHideEdges`, the active panel and `savedState` into the store globally, and reads the shown space's saved state

Rendering corrects itself on thaw (dirty effects re-run), but these setup-time side effects don't.

## Scope
- Panel mount effects (and immediate watchers in their children) target their grid's space: `useSpaceGrid().spaceId` → `slots.for(id)`.
- A hidden-grid restore in the layout store: restores from that space's saved state and touches no store globals; `activateGrid` treats it as already restored (the `show` path).
- `recentlyShown` insertion right after the shown head, so the prewarmed grid joins the warm set.
- `runVeiledSwitch` already skips the veil once `layoutStore.hasGrid(id)` is true.

## Done when
- Hovering a cold tile for its peek delay, then clicking, enters without a veil.
- The shown space's terminal/editor active groups, chat zone and auto-hide edges are unchanged by a prewarm (unit test).

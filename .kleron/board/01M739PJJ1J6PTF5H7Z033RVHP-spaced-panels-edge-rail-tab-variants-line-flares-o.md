---
taskId: 01M739PJJ1J6PTF5H7Z033RVHP
title: 'Spaced panels: edge-rail tab variants (line + flares on left/right/bottom)'
status: in-review
priority: medium
labels:
  - spaced-panels
  - ui-2-0
workstream: WS9
workstreamId: WS9-37
dependsOn:
  - 01M739PCSMV94RN2SQZ1SN1ZDP
order: 7
created: '2026-11-10T17:57:08.287Z'
updated: '2026-11-11T02:38:00.096Z'
---
Spec: [[spec-spaced-panels]], §5.4, §6 unit 8. S8, S9, S15.

Branch `ws9/spaced-panels-rail-tabs` from `experiment/ui-2-0`. Merge it back locally (S18). This is the last card in the serial `PanelHost.vue` chain.

## Scope (`PanelHost.vue`, the per-rail rules from line ~820 on)
- Carry the top-strip construction from the flares card (strip line that breaks under the active tab, plus scoop flares) over to the **left, right and bottom** edge-rail strips. Rotate or mirror the flare corners for each edge.
- Remove the per-rail `border-bottom: 1px solid var(--kleron-tab-chrome)` rules (lines ~854, ~877, ~900) once the new construction covers them.
- Collapsed rails stay a bare strip on the canvas in spaced mode, with no card (S15). Check that the line and flares still read correctly there.
- Hide the flares while dragging. They collapse at radius 0.

## Done when
- Every rail edge matches the top strip in flush and spaced mode: collapsed, expanded and auto-hide hover.
- No per-rail `border-bottom` rules are left.
- `npm run lint && npm run typecheck` is green.

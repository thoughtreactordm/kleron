---
taskId: 01M7DXAYCPHN4NFG5BC0983ZPX
title: Cold-return veil and hover prewarm
status: in-progress
priority: medium
labels:
  - p2
workstream: WS35
workstreamId: WS35-13
dependsOn:
  - 01M7DXAN927VVV8SG9KT85Z6SD
order: 0
created: '2026-11-14T20:52:43.028Z'
updated: '2026-11-14T23:51:24.974Z'
---
Spec: [[spec-hub]] (H22; P2 findings, card P2-e).

Rebuilding an evicted grid blocks the main thread for up to about 280 ms, which stalls the camera transition. Hide it rather than show it.

## Scope
- **Veil.** On a cold return, a veil styled like the boot splash (`#splash` in `src/renderer/index.html`) covers the switch: a blurred backdrop of the view being left, with a mark animation that is CSS-only (compositor: `transform` / `opacity`), so it keeps moving while the main thread is busy. Mount the grid behind it, wait until it settles (two frames after the layout restore, no long task pending), then run the camera transition. Under reduced motion it is opacity only.
- **Hover prewarm.** When a tile's hover peek opens (strip or Hub), start rebuilding that space's grid, so most clicks find it warm. A prewarm may evict another warm grid. If the click never comes, the grid simply stays in the warm set.
- Warm returns are unchanged (28 ms, no veil).

## Done when
- A cold return shows no frozen frame mid-transition (check with the WS35-5 timer: the camera move starts after the last long task).
- Hovering a cold tile for its peek delay, then clicking, enters without a veil.

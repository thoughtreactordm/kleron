---
taskId: 01M7DXAYCPHN4NFG5BC0983ZPX
title: Cold-return veil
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
updated: '2026-11-15T00:03:26.009Z'
---
Spec: [[spec-hub]] (H22; P2 findings, card P2-e).

Rebuilding an evicted grid blocks the main thread for up to about 280 ms, which stalls the camera transition. Hide it rather than show it.

**Hover prewarm was split out** (2026-11-14) into "Hover prewarm for cold grids": a grid built for a space that isn't shown mounts its panels against the shown space's store views, so their mount effects write into the wrong space.

## Scope
- **Veil.** On a cold return, a veil styled like the boot splash (`#splash` in `src/renderer/index.html`) covers the switch: a blurred backdrop of the view being left, with a mark animation that is CSS-only (compositor: `transform` / `opacity`), so it keeps moving while the main thread is busy. Mount the grid behind it, wait until it settles (two frames after the layout restore, no long task pending), then run the camera transition. Under reduced motion it is opacity only.
- Warm returns are unchanged (28 ms, no veil).

## Done when
- A cold return shows no frozen frame mid-transition (check with the WS35-5 timer: the camera move starts after the last long task).

## Result (headless, 5 spaces, warm set 3)
- Cold enters, from a space and from the Hub: veil up in about 1 ms, the last long task ends at 360–405 ms, and the reveal lands at 438–465 ms. No long task after the reveal, and the worst frame during the camera is 17–33 ms.
- Warm: no veil. The Hub back to the shown space takes 26 ms.
- Under the veil, the space being left stays visible (checked with the veil hidden).

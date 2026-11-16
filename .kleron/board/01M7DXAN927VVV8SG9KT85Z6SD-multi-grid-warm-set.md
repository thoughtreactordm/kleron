---
taskId: 01M7DXAN927VVV8SG9KT85Z6SD
title: Multi-grid warm set
status: in-review
priority: high
labels:
  - p2
workstream: WS35
workstreamId: WS35-12
dependsOn:
  - 01M7DXACSVNAFSAXHPC31YGZ52
order: 15
created: '2026-11-14T20:52:33.696Z'
updated: '2026-11-14T23:51:03.608Z'
---
Spec: [[spec-hub]] (H21; P2 findings, card P2-d).

The visible space and the 2 most recently visible keep their grids mounted behind it. Returning to a warm grid measured 28 ms. An older grid unmounts and is rebuilt from its stores (about 400 ms; the cold-return card hides that).

## Scope
- One `PanelHost` per warm space, each with its own Dockview API. The layout store's `resolvePosition` ladder and programmatic opens target the visible space's API.
- **Native views get a per-grid veil.** Each `PanelHost` provides `veiled = space isn't the visible one || switching`, and `useNativeViewOverlay` injects it instead of reading the module-level `spaceVeiled`. Previews of live spaces stay alive but hidden (H2). Artifact views follow their grid: eviction disposes them, and a remount recreates them.
- Eviction is least recently visible first.
- New setting `hub.warmSpaces`: default 3, Lite 2, with `tier: { values: { lite: 2 } }` in `metadata.ts`. Add a Settings control and its description.
- The leak fix this depends on is already in (ce849c16, PanelHost aborts its `onReady` listeners), and the edge-hover listeners already bind to their own host element.

## Done when
- With 4 live spaces, 3 grids are mounted and the 4th is rebuilt on return.
- Memory stays roughly flat across many evictions: check with the WS35-5 harness (`/tmp/ws35-harness`, or the recipe in the spec).
- Native views never paint over another space.

---
taskId: 01M739NVHQV5PEJ0QP0XDSZ2GM
title: 'Spaced panels: native view inset for Preview and Artifact'
status: in-review
priority: medium
labels:
  - spaced-panels
  - ui-2-0
workstream: WS9
workstreamId: WS9-33
dependsOn:
  - 01M739N78T11BR2AA61SZFQ9HJ
order: 4
created: '2026-11-10T17:56:44.726Z'
updated: '2026-11-10T22:25:26.195Z'
---
Spec: [[spec-spaced-panels]], §5.7, §6 unit 7. S14.

Branch `ws9/spaced-panels-native-view` from `experiment/ui-2-0`. Merge it back locally (S18). This card can run beside the `PanelHost.vue` chain.

## Why
Panel toolbars stay square, so only the card's bottom corners are rounded. `WebContentsView.setBorderRadius()` takes one value for all four corners, and native views paint above the DOM, so CSS can't mask them. The fix is to keep the view square and pull it in from the rounded corners.

## Scope (`src/renderer/src/composables/useNativeViewOverlay.ts`)
- **Never call `setBorderRadius`.** The view stays at radius 0 in both modes.
- Spaced mode: shrink the rect before it goes through `previewSetBounds`.
  - Bottom: inset by the resolved panel radius in px, so the view ends above the card's rounded bottom corners.
  - Sides and bottom: also inset by the 1px card edge, so the view never covers it. The spike found whether the edge is a `border` or an `outline`; inset to match.
- Flush mode: the rect is unchanged from today.
- It applies to both Preview and Artifact through the shared composable.
- Read the radius and mode from the resolved theme values (`--kleron-panel-gap-px`, `data-panel-spacing`, radius ladder). Don't measure the DOM.
- Resize the rect when the mode or radius changes live.

## Done when
- In spaced mode, the Preview and Artifact views clear the card's rounded bottom corners and edge at 4px and 8px gaps, and at radius 0.
- No `setBorderRadius` call exists.
- `npm run lint && npm run typecheck` is green.

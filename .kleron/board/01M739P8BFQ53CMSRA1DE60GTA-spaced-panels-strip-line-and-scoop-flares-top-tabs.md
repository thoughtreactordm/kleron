---
taskId: 01M739P8BFQ53CMSRA1DE60GTA
title: 'Spaced panels: strip line and scoop flares (top tabs)'
status: in-review
priority: medium
labels:
  - spaced-panels
  - ui-2-0
workstream: WS9
workstreamId: WS9-35
dependsOn:
  - 01M739NFXT1GYH9E1T9XW7QZK6
order: 5
created: '2026-11-10T17:56:57.838Z'
updated: '2026-11-10T22:33:02.424Z'
---
Spec: [[spec-spaced-panels]], §5.4, §6 unit 4. S7, S8, S9. Read the spike findings first: the wrapper backgrounds, the 1px shift and GPU flares.

Branch `ws9/spaced-panels-flares` from `experiment/ui-2-0`. Merge it back locally (S18). This card is second in the serial `PanelHost.vue` chain. **Top tabs only.** The rail edges come later.

## Target
The line under the strip runs the full width and breaks only under the active tab. The active tab's outline rises out of that line through two concave flares, in both modes.

## Scope (`PanelHost.vue`)
- **Flush:** `box-shadow: inset 0 -1px 0 var(--kleron-tab-chrome)` on `.dv-tabs-and-actions-container`. The opaque active tab covers it, and the transparent inactive tabs and header buttons let it show.
- **Spaced:** the line is the card's own top edge. Shift the strip down 1px (`translate: 0 1px`, no layout change) so the active tab's fill covers the edge. If the spike showed this works cleanly, use the same construction in flush mode (a `border-top` on the content container) and drop the inset shadow. Don't use a tab overhang, because the tab container clips overflow.
- **Flares:** `::before` and `::after` on the active tab. Each is a square of side `--ui-radius` at the tab's bottom corners, in the panel colour, with `border-radius: 100%` and `corner-shape: scoop` on the corner facing away from the tab. Each carries the 1px outline on its curved edge only. No fallback: Kleron only runs on its bundled Chromium.
- Hide the flares on `.dv-tab-dragging`. They collapse to nothing at radius 0.
- A flare clipping at the edge of a scrolled strip is accepted.

## Done when
- The line breaks only under the active tab, in flush and spaced mode, light and dark.
- The flares join the tab outline to the line with no gaps.
- Square joins at radius 0.
- `npm run lint && npm run typecheck` is green.

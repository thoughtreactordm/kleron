---
taskId: 01M739NFXT1GYH9E1T9XW7QZK6
title: 'Spaced panels: Dockview gap, cards and canvas strip'
status: in-review
priority: medium
labels:
  - spaced-panels
  - ui-2-0
workstream: WS9
workstreamId: WS9-31
dependsOn:
  - 01M739N0Y6QNHAS1BB31ZMF1S3
  - 01M739N78T11BR2AA61SZFQ9HJ
order: 2
created: '2026-11-10T17:56:32.825Z'
updated: '2026-11-10T18:46:23.686Z'
---
Spec: [[spec-spaced-panels]], §5.3, §6 unit 3. S3, S4, S5, S12, S13, S15, S16. Read the spike findings section first.

Branch `ws9/spaced-panels-dockview` from `experiment/ui-2-0`. Merge it back locally (S18). This card starts the serial `PanelHost.vue` chain (3 → 4 → 5 → 8), so nothing else touches `PanelHost.vue` while it's open.

## Scope (`src/renderer/src/components/layout/PanelHost.vue`)
- `kleronTheme` (line ~103) becomes a computed: `gap: panelGapPx(resolved tokens)` and `dndPanelOverlay: 'content'`. It recomputes when the resolved theme changes. Use `theme.gap` only. Don't use Dockview's `.dockview-spaced` class (S3).
- Pad the host's outer edge by the same gap.
- `--dv-tabs-and-actions-container-background-color` becomes `var(--kleron-surface-canvas)` in **both** modes, replacing the `color-mix(... black)` (S16).
- `--kleron-tab-chrome` (lines ~623 and ~658) becomes `var(--kleron-border-base)` in both colour modes (S13).
- Spaced mode only:
  - `.dv-content-container` gets the panel radius (from the `--radius-xl` ladder, S4), a 1px `--kleron-tab-chrome` edge, and clips its content.
  - `.dv-groupview` background goes transparent.
  - If the spike found `.dv-render-overlay` in use, round it the same way.
  - First-tab left inset is at least panel radius plus flare radius.
  - Drop-target overlays take the panel radius.
  - **Collapsed edge rails** (S15): no radius, no edge, transparent content. Bare strip on the canvas. Expanded and auto-hide-hover rails are normal cards.
- No shadows (S12). No rounding in flush mode (S5).

## Done when
- Changing `shape.panelGap` in the token editor updates the layout live.
- Flush mode looks like today, with the strip shade within one step.
- `npm run lint && npm run typecheck` is green.

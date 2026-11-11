---
taskId: 01M739N0Y6QNHAS1BB31ZMF1S3
title: 'Spaced panels: spike (findings only)'
status: in-review
priority: medium
labels:
  - spaced-panels
  - ui-2-0
  - spike
workstream: WS9
workstreamId: WS9-29
order: 0
created: '2026-11-10T17:56:17.477Z'
updated: '2026-11-10T18:14:28.914Z'
---
Spec: [[spec-spaced-panels]], §6 unit 1, S19.

**Findings only. The code gets thrown away.** On a throwaway branch `ws9/spaced-panels-spike` (cut from `experiment/ui-2-0`), hardcode a gap (try 4px and 8px) and the spaced-mode rules from §5.3–5.5 straight into `src/renderer/src/components/layout/PanelHost.vue`. Don't merge it.

## Check and record
- Edge rails: collapsed, expanded and auto-hide hover (`PanelHost.vue:465–572`, `layout.ts` `collapsedSize: 38`). Find which class or state marks a **collapsed** edge group. S15 needs it, because collapsed rails are a bare strip with no card.
- Maximized group, tab drag between groups, drop-target overlays, pop-out windows, restored layouts.
- Do Dockview's wrappers between the strip and the tabs have backgrounds? This decides the inset-shadow construction in §5.4.
- Does the 1px strip shift (`translate: 0 1px`) cleanly open the card's top border under the active tab? If it does, use one construction for both modes.
- `corner-shape: scoop` flares under **GPU compositing** in the real app. The earlier probe was software-only.
- Does any panel use `.dv-render-overlay`?
- Is the card edge drawn as `border` (inside the box) or `outline` (outside)? This sets the native-view inset in §5.7.
- **Canvas values** per variant (light, dark, dim, OLED). Each must match today's strip mix (91.5% / 97% with black) within one ramp step (S16). Treat OLED with care.

## Done when
- A "Spike findings" section is added to [[spec-spaced-panels]], and open question 1 (canvas values) is closed there.
- The spike branch is deleted without merging.

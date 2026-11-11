---
taskId: 01M739PCSMV94RN2SQZ1SN1ZDP
title: 'Spaced panels: sashes in spaced mode'
status: in-review
priority: low
labels:
  - spaced-panels
  - ui-2-0
workstream: WS9
workstreamId: WS9-36
dependsOn:
  - 01M739P8BFQ53CMSRA1DE60GTA
order: 6
created: '2026-11-10T17:57:02.386Z'
updated: '2026-11-10T23:30:40.598Z'
---
Spec: [[spec-spaced-panels]], §5.5, §6 unit 5.

Branch `ws9/spaced-panels-sashes` from `experiment/ui-2-0`. Merge it back locally (S18). This card is third in the serial `PanelHost.vue` chain.

## Scope (`PanelHost.vue`)
- Today, sashes draw a 1px `--ui-border` line with `::after`, turning `--ui-secondary` on hover.
- **Flush:** unchanged.
- **Spaced:** no resting line, since the gap itself separates the cards. On hover and drag, show a rounded bar in `--ui-secondary`, centred in the gap.
- Check horizontal and vertical sashes, and the sashes next to edge rails.

## Done when
- Spaced mode has no resting sash lines, and hover and drag show the rounded bar centred in the gap at 4px and 8px.
- Flush mode is pixel-identical to today.
- `npm run lint && npm run typecheck` is green.

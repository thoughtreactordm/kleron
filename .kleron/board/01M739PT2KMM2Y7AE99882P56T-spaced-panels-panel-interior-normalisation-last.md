---
taskId: 01M739PT2KMM2Y7AE99882P56T
title: 'Spaced panels: panel interior normalisation (last)'
status: in-review
priority: low
labels:
  - spaced-panels
  - ui-2-0
workstream: WS9
workstreamId: WS9-38
dependsOn:
  - 01M739NFXT1GYH9E1T9XW7QZK6
  - 01M739P8BFQ53CMSRA1DE60GTA
  - 01M739PCSMV94RN2SQZ1SN1ZDP
  - 01M739PJJ1J6PTF5H7Z033RVHP
  - 01M739NNCVSJ5PVJ1QWSAF8RXE
  - 01M739NVHQV5PEJ0QP0XDSZ2GM
  - 01M739P0AFKS1FQF3VWKWSZ22Q
order: 9
created: '2026-11-10T17:57:15.986Z'
updated: '2026-11-11T04:39:46.746Z'
---
Spec: [[spec-spaced-panels]], §5.8, §6 unit 10. **The last card in the set.** Start it only after every other spaced-panels card has merged into `experiment/ui-2-0`.

Branch `ws9/spaced-panels-interiors` from `experiment/ui-2-0`. Merge it back locally (S18).

## Why
Panel headers don't match each other, which shows up badly once panels are cards. This also tidies flush mode slightly, and that's accepted.

## Scope
- Move the Agents (`px-3 py-2`), Preview (`px-2 py-1 bg-muted`) and Artifact (`px-2 py-1 bg-elevated`) headers onto `_shared/PanelHeader.vue` (`px-4 py-2`), with one padding and one background. Panel toolbars stay **square**.
- Replace the scoped `.panel-body` class (used in 7 files) with Nuxt UI and Tailwind utilities. No `<style scoped>`.
- Panel roots stop setting their own `bg-default`. The Dockview content container owns the surface.
- Re-check the Preview and Artifact native-view inset (S14) after the header changes, since header height feeds the rect.

## Done when
- The Agents, Preview and Artifact headers use `PanelHeader`.
- No `.panel-body` scoped class is left, and no panel root sets `bg-default`.
- Flush and spaced mode both look right across all panels.
- `npm run lint && npm run typecheck` is green.

---
taskId: 01M808ENCZDPW0WMM9W4ZXY931
title: Familiar tiles in the Spaces strip with the hover peek
status: in-review
priority: high
labels:
  - familiar
  - squad
  - p1
  - hub
  - ui
workstream: WS37
workstreamId: WS37-9
dependsOn:
  - 01M808D7KKKS2MZSVYCGGMFRN5
effort: high
order: 5
created: '2026-11-21T23:53:19.004Z'
updated: '2026-11-22T05:24:34.992Z'
---
[[spec-familiar-squad]] §7 (R24, U1, U6). Mock: `scripts/mocks/squad`, components `MockFamiliarTile.vue` and `MockFamiliarPeek.vue` (first drafts; reference tab for the states).

## Do
- **Tiles:** Familiar tiles go in the strip's bottom slot, where `FamiliarGlyphButton` sits today, behind a divider from the spaces. Each is `FamiliarAvatar` in a `size-10` ghost `UButton` inside a `UChip`, matching `SpaceTile` (U6):
  - **working:** a success dot;
  - **needs you:** a warning count;
  - **waiting or paused:** dimmed and asleep;
  - **done:** a brief happy face.
- **Peek (U1):** hover opens a peek in `SpacePeek`'s layout:
  - status and asks;
  - the running job;
  - next up;
  - a three-up tally (done today, in review, next up);
  - a waiting reason when there is one;
  - footer actions: Pause, Domain file, Switch off.

  Generalise `SpacePeekPopover`, tab-join included, to take any peek body rather than copying it.
- **Drop target:** a tile accepts a dragged card. Dropping it assigns the card to that Familiar, as the routing override (R9).
- **Data:** the squad host feeds the state through a renderer store fed by host change events. Use `*For` accessors, not focused projections.

## Done when
- Vivi and Cid tiles show live state.
- Hovering shows the peek with real data.
- Dropping a card on a tile assigns it.
- The space tiles look and behave exactly as before.

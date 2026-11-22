---
taskId: 01M808ETATJXD1WE73T570QMH3
title: 'Click popover: a Familiar''s thread without leaving your space'
status: in-review
priority: medium
labels:
  - familiar
  - squad
  - p1
  - ui
workstream: WS37
workstreamId: WS37-10
dependsOn:
  - 01M808EEPZVE7Q88YKPC66235J
  - 01M808ENCZDPW0WMM9W4ZXY931
effort: medium
order: 6
created: '2026-11-21T23:53:24.055Z'
updated: '2026-11-22T05:46:38.041Z'
---
[[spec-familiar-squad]] §7 (U13, U21). Mock: `scripts/mocks/squad2` tab E, `MockFamiliarPopover.vue` (first draft).

## Do
- **Opening:** clicking a Familiar's strip tile opens a popover anchored to the tile (about 26 × 34 rem). It closes on Escape or a click outside (U21).
- **Header:** avatar, name, status badge, then the domain and outcome. Actions:
  - Pause or Resume;
  - Domain file (opens the file in the editor);
  - **Open thread in the Hub**.
- **Body:** the Familiar's thread, using the same message and job-line rendering as the Hub thread. Job lines carry **Open job**, which switches to that space's job chat.
- **Composer:** messages go to the Familiar's thread. Steering works the same as in the thread (U15).
- **Hover** still shows the peek from the strip tiles card.

## Done when
- From inside a space, clicking Vivi's tile shows its thread over the space.
- You can message Vivi, open a job chat or jump to the Hub thread.
- Escape closes the popover.

---
taskId: 01M808F1V3GKEBVJ89QZ8B6PV2
title: 'Squad asks in Needs you, grouped by Familiar'
status: in-review
priority: high
labels:
  - familiar
  - squad
  - p1
  - hub
  - ui
workstream: WS37
workstreamId: WS37-11
dependsOn:
  - 01M808DMZ817F71SP8W8MYR3B0
  - 01M808DWBA81BHC25XEXK10654
effort: medium
order: 7
created: '2026-11-21T23:53:31.744Z'
updated: '2026-11-22T06:27:06.413Z'
---
[[spec-familiar-squad]] §7 (R10, R14, R23, U2). Mock: `scripts/mocks/squad`, `MockNeedsYou.vue` (first draft).

## Do
- Extend `useNeedsYou` and `HubNeedsYou` with `SquadAsk` items. There is no separate Familiar inbox (R23).
- **Grouping (U2):**
  - Each Familiar gets a collapsible group, headed by its avatar, name and count. Groups come first, and items within a group run oldest to newest.
  - Then a **routing** section (a neutral split icon, since the app asks), also oldest to newest.
  - Then your own chats' prompts, unchanged.
- **Inline actions:**
  - `post`: shows the draft, with Send, Edit and Dismiss.
  - `delete`: Delete and Keep.
  - `spend`: Allow once, Raise allowance and Wait.
  - `stuck`: Give a hint and retry, Take over and Move to To Do.
  - `route`: one button per Familiar offered.
- Every action is reported on failure with `notifyError`.
- The strip tile's warning count and the space attention signal follow these asks. Credit the ask to its job's space.
- Replace today's Familiar approval items. The old approval kind goes when the old engine is retired.

## Done when
- Each ask kind renders and its action works, from a real job.
- Order and grouping match U2.
- Counts on the tiles and on the Needs you header agree.

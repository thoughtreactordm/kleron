---
taskId: 01M4RW0YNH56G4CPT79Y71AY0Y
title: 'Agents panel: group History by day with show-more'
status: in-progress
priority: medium
labels:
  - agents-panel
  - density
workstream: WS9
workstreamId: WS9-20
dependsOn:
  - 01M4RW0FRC210ZVWGRDPPGN4SN
order: 3
created: '2026-10-12T20:14:20.336Z'
updated: '2026-10-12T21:34:16.192Z'
---
Spec: [[spec-agents-panel-density]] · Finding **A10** · Decision **D9** · Card 6 of 7 (after card 4, parallel with card 5)

## Why
History grows without limit and has no structure, so the panel turns into an endless scroll of old runs.

## Scope
- Group `historyGroups` by local day of `updatedAt`: **Today / Yesterday / This week / Older**. Use small `type-section-label` subheads and skip empty groups.
- Show the newest **10** conversations across groups, then a `UButton` (ghost, xs) labeled "Show N more". Each click reveals 10 more.
- The History section header is collapsible (chevron) and keeps its count and Clear. The collapsed state and revealed count persist in panel-local state (not a settings key) and survive panel re-mount within a session.
- Pure grouping and paging helpers go in `runFormat.ts` or a sibling module, with unit tests (day boundaries, paging).

## Acceptance
- 25 history conversations render as 10 rows plus "Show 15 more".
- Day subheads are correct across midnight.
- Collapsing History hides everything except its header.
- Lint, typecheck and tests pass.

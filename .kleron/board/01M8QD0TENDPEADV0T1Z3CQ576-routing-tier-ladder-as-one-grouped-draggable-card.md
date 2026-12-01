---
taskId: 01M8QD0TENDPEADV0T1Z3CQ576
title: >-
  Routing: tier ladder as one grouped, draggable card that shows only problems;
  Strong tier turns red
status: in-review
priority: medium
labels:
  - settings
  - routing
workstream: WS45
workstreamId: WS45-13
dependsOn:
  - 01M8QD0MPQW9CA9NE71QHEKTRV
order: 6
created: '2026-11-30T23:35:40.243Z'
updated: '2026-12-01T01:28:00.226Z'
---
Implements `spec-settings-routing` **RS8, RS9, RS11, RS13, RS16**.

**Scope**
- The tier ladder becomes one card grouped by tier. Each tier header has a badge, a hint and a grouped "Add" `USelectMenu` (RS8).
- Rows can be dragged within a tier and between tiers using native HTML5 drag and drop, the same approach as the Hub spaces column and the terminal and code tabs. No new dependency (RS16). Each row's `⋯` menu has Move up, Move down, Move to tier and Remove, which is also the keyboard path.
- Rows show only problems: a "not runnable" badge with its reason, or a "no tools" badge. Capabilities, context and price go in an info tooltip. Remove the "Ladder problems" alert (RS9).
- Recheck and "Suggest from catalog" stay in the ladder header, and Suggest still confirms before replacing (RS11).
- RS13: the Strong tier colour becomes `error` in `src/renderer/src/utils/delegateTier.ts`. This applies app-wide, job badges included.
- Factor the ordered-list drag and menu so WS45-15 (decision transports) can reuse them. Don't fork it.

**Done when:** a model can be added, reordered, moved between tiers and removed, by drag and by the menu, and the changes persist. Lint, typecheck and tests pass.

---
taskId: 01M4XSWHSPFCGCA94HHF7BY0A9
title: 'Triage section: collapsed by default + height cap'
status: in-progress
priority: medium
labels:
  - kanban
  - ux
  - 0.26.x
workstream: WS30
workstreamId: WS30-2
effort: low
order: 125
created: '2026-10-14T18:13:11.092Z'
updated: '2026-10-22T15:58:55.581Z'
---
**Goal:** Stop the triage section from pushing the board down. Spec: [[spec-kanban-upgrades]] §7 A3 (decision P6).

### Problem
- Open state is a local `ref(true)` (`KanbanTriageSection.vue:2`, `78`). It reopens whenever the parent's `v-if` remounts it (`KanbanPanel.vue:93-94`).
- No height cap: the content wrapper (`KanbanTriageSection.vue:21`) grows with the card list above the `flex-1 min-h-0` board row (`KanbanPanel.vue:101`).

### Scope
- New setting `kanban.triageAutoOpen` (default `false`). Metadata tier: `'ungated'` // sub-setting of kanban.showTriageSection. Wire it into `SettingsKanban.vue` (getter/setter, control, description).
- The initial open state comes from the setting. After a manual toggle, the state stays sticky for the session across remounts (module-level or store state, not the component ref).
- Cap the collapsible content at ~`max-h-48` with internal scroll.

### Verify
- Fresh launch with triage cards: the section is collapsed and the board keeps its height.
- Expand, switch panels and come back: it is still expanded.
- With 30+ triage cards the section scrolls internally.
- `npm run lint && npm run typecheck`

### Lifecycle
0.26.x patch. Push → in-review.

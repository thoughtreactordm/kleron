---
taskId: 01M4RW15QPY42TNPEJT5BA1CYB
title: 'Agents panel: wide analytical mode (table and summary strip)'
status: backlog
priority: low
labels:
  - agents-panel
  - responsive
  - analytics
workstream: WS9
workstreamId: WS9-21
dependsOn:
  - 01M4RVZMXHGXJ60ZHCM06XKMR1
  - 01M4RVZZ77681BVDKS4ZSGKR65
order: 149
created: '2026-10-12T20:14:27.573Z'
updated: '2026-10-12T20:14:27.573Z'
---
Spec: [[spec-agents-panel-density]] (see "Wide layout") · Findings **B4, B5** · Decision **D1** · Card 7 of 7 (after cards 2 and 3; land after 4–6 because all touch `AgentsPanel.vue`)

## Why
The panel normally lives in a sidebar, but docked wide (bottom or right) it should serve an analytical purpose instead of stretching narrow cards across the space.

## Scope
- At panel width **≥ 42rem**, switch to wide mode. Measure with a ResizeObserver and swap with `v-if`; follow the pattern in `KanbanStreamsView.vue`. The table and the list are different trees, so CSS-only won't work.
- **Summary strip:** Running · Needs input · Conversations today · Cost today · Cost this week (local day, from `updatedAt`). Derive it from `conversationGroups`; no new persistence.
- **`UTable`** (house reference: `SettingsRouting.vue`), one row per `ConversationRunGroup`. Columns:
  - Status (dot + full label)
  - Conversation (icon + title)
  - Agent
  - Models
  - Branch (worktree only)
  - Duration
  - Cost (exact)
  - Subagents (`running/total`)
  - Last activity (relative, with the absolute time in a tooltip)
  - Actions (the same overflow menu from card 3)
- Sortable by Last activity (default, descending), Cost and Duration. A `UTabs` segmented filter: All / Active / History.
- Clicking a row focuses the chat. Subagents expand as a table sub-row, reusing card 5's lazy hydrate.
- Panel jobs (Prose AI) stay as a compact list under the table.

## Acceptance
- Resizing the panel across 42rem swaps layouts with no lost state (filter, sort and expanded rows survive where it makes sense).
- Summary-strip totals match the sum of the table's cost column for the same window.
- Lint and typecheck pass. Ask the user to verify docked wide in their dev instance.

---
taskId: 01M4RW0SK954F1JRR4XQE6K8R8
title: 'Agents panel: collapsible subagent summary with lazy hydration'
status: in-review
priority: medium
labels:
  - agents-panel
  - density
  - perf
workstream: WS9
workstreamId: WS9-19
dependsOn:
  - 01M4RW0FRC210ZVWGRDPPGN4SN
order: 4
created: '2026-10-12T20:14:15.142Z'
updated: '2026-10-12T21:34:14.863Z'
---
Spec: [[spec-agents-panel-density]] · Findings **A5, A6, A7** · Decisions **D10, D11, D14** · Card 5 of 7 (after card 4, parallel with card 6)

## Why
- **A5:** Background tasks and Subagents each get a bordered, tinted sub-panel inside the card.
- **A6:** subagent lists have no cap. A watch in `AgentRunCard.vue` also **re-hydrates evicted subagents from SQLite for every history card on mount** (`backgroundTasksStore.hydrateConversation`). The panel pays a DB read per old card for rows nobody opened.

## Scope
- Replace both blocks with one summary chip on the row, e.g. `▸ 2 running · 5 subagents`, which also counts background tasks. Use `UCollapsible` or an equivalent Nuxt UI primitive.
  - Running rows with live subagents start **expanded**. Everything else starts collapsed.
  - Expanded rows are `SubagentRow`s indented under the row, with **no bordered box**. Background tasks render as simple icon + label rows in the same list.
- Add "Expand / collapse subagents" to the overflow menu from card 3.
- **D11:** remove the mount-time hydrate watch. Call `hydrateConversation(convId)` on first expand only, and show a small loader while it's in flight. Before the first expand, the summary count on history rows can read "Subagents" with no count.
- `agents.showBackgroundTasks` still gates the whole summary (D14; no new setting).

## Acceptance
- Mounting a panel with 30 history conversations triggers zero `hydrateConversation` calls.
- Expanding a history row loads and shows its subagents.
- No nested bordered surfaces remain inside a row.
- Lint and typecheck pass.

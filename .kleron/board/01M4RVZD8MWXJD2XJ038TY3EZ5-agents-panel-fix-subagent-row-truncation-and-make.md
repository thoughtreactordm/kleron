---
taskId: 01M4RVZD8MWXJD2XJ038TY3EZ5
title: 'Agents panel: fix subagent row truncation and make run status accessible'
status: in-review
priority: high
labels:
  - agents-panel
  - responsive
  - a11y
  - bug
workstream: WS9
workstreamId: WS9-15
order: 0
created: '2026-10-12T20:13:29.746Z'
updated: '2026-10-12T20:45:55.025Z'
---
Spec: [[spec-agents-panel-density]] · Findings **B2, B1, A7** · Card 1 of 7 (no deps, parallel with card 2)

## Why
- **B2 (bug):** in `SubagentRow.vue` the model span is `shrink-0 truncate`, so `shrink-0` wins and the model never truncates. The right cluster (duration, route badge, status badge, maximize icon) is also `shrink-0`. At sidebar width the **title** is what shrinks to nothing.
- **B1:** at sidebar width the run status chip collapses to a 6px dot (`@2xs` gate), with no tooltip and no aria label. Status is conveyed by color alone.
- **A7:** subagent rows pack 7 parts. The status badge repeats the status icon, and the maximize icon repeats the fact that the whole row is a button.

## Scope
- `SubagentRow.vue`:
  - The title gets `flex-1 min-w-0 truncate` and the model gets `min-w-0 truncate` (no `shrink-0`). Shrink order is model first, then title.
  - Drop the `UBadge` status label; the status icon carries status. Give the icon a tooltip and aria label with `SUBAGENT_STATUS_LABELS`.
  - Drop the `i-lucide-maximize-2` icon.
  - Keep duration and `DelegateRouteBadge`.
- `AgentRunCard.vue` / `runStatusStyle.ts`: the status dot gets `role="img"`, `aria-label="Status: <label>"` and a `UTooltip` with the label at every width (D5). Leave the chip's label gating as is; card 4 replaces the chip.

## Acceptance
- At about 240px panel width, a subagent row with a long model id still shows at least ~8 characters of its title, and the model truncates first.
- Hovering or focusing any run status dot shows its label, and a screen reader announces it.
- `npm run lint && npm run typecheck` pass.

---
taskId: 01KV8HJQYQMN8EE6RKNYHFPQ9X
title: AgentsPanel responsive redesign (narrow widths)
status: in-progress
priority: medium
labels:
  - renderer
  - panel
  - agents
  - responsive
workstream: WS9
workstreamId: WS9-4
effort: medium
order: 0
created: '2026-06-16T15:42:41.623Z'
updated: '2026-09-03T20:03:18.741Z'
---
**Agent:** _tbd_ (effort: medium) · AgentsPanel cramped/overflow at narrow widths; structural reflow allowed.

**Goal:** Refactor AgentsPanel to reflow gracefully at narrow widths using container queries (panel width ≠ viewport). Structural changes (breakpoint layout switches, collapse/reflow sections) are in scope.

### Scope
- `src/renderer/src/components/panels/AgentsPanel.vue:1-99` — audit `flex flex-col` layout for overflow at narrow widths.
- `src/shared/panels.ts:57` — `minWidth:360` may need adjustment.
- Implement breakpoints (Tailwind container queries):
  - Wide (≥480px): current layout.
  - Narrow (<480px): stack sections vertically, collapse the History header, truncate labels.

### Verify
- Narrow widths: no horizontal scroll; labels readable; run cards stack; no layout shift on resize.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
None. Push → in-review. Context: [[pre-1-0-backlog-triage]].

---
taskId: 01M4XT00S3HEG6Q0MY0HGKVBD8
title: 'Seed import: ticket sub-tasks + checklist → triage (''imported'')'
status: backlog
priority: low
labels:
  - kanban
  - pm-linking
  - triage
  - 0.27.0
workstream: WS30
workstreamId: WS30-17
dependsOn:
  - 01M4XSYC0157149BTPXD2N75TZ
effort: medium
order: 172
created: '2026-10-14T18:15:04.736Z'
updated: '2026-10-14T18:15:04.736Z'
---
**Goal:** Turn a ticket's existing breakdown into candidate microtasks, using the triage flow. Spec: [[spec-kanban-upgrades]] decision D15.

### Scope
- `KanbanTriageKind` gains `'imported'`, with a fixed color in `utils/kanbanMeta.ts` and a sort position in `KanbanTriageSection.vue:80-84`. MCP `triageKind` enums are updated.
- After a bind (the link UX card's confirm step), offer "Import N items as triage": the snapshot's `children` (sub-tasks / sub-issues) + unchecked `checklist` items. Each becomes a `triage` card in the new workstream (title = item text; body = a back-reference to the parent key/URL, plus the child's URL when there is one).
- Accept / dismiss uses the existing triage flow. **One-shot only**: re-binding or refreshing never re-imports, and nothing syncs back.
- Dedupe within the import (a checklist item that duplicates a sub-task title is imported once).

### Verify
- Bind a ticket with 3 sub-tasks + a 4-item checklist (1 checked) → 6 triage items offered; accept 2 → they land in the chosen column under the workstream.
- Refresh after a ticket edit → no new triage items.
- `npm run lint && npm run typecheck`

### Lifecycle
0.27.0. Push → in-review.

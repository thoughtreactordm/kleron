---
taskId: 01M4XSYRBV5BZ22FX13FTZ5WSM
title: Linear adapter
status: backlog
priority: medium
labels:
  - kanban
  - pm-linking
  - linear
  - 0.27.0
workstream: WS30
workstreamId: WS30-11
dependsOn:
  - 01M4XSY2SQFA0DNTKZXJ24QH5R
effort: medium
order: 166
created: '2026-10-14T18:14:23.352Z'
updated: '2026-10-14T18:14:23.352Z'
---
**Goal:** A read-only Linear provider. Spec: [[spec-kanban-upgrades]] §4.1, §4.3, §5.

### Scope
- `parseRef`: `https://linear.app/<workspace>/issue/<KEY-n>/<slug>` and bare `KEY-n`. A bare key only resolves when the project default provider is Linear, since it is ambiguous with Jira. Scope: workspace.
- Auth: personal API key in `SecretsService` (`pm.linear.apiKey`). `authStatus` queries `viewer`.
- `fetch` via GraphQL: identifier, title, description (markdown), `state { name type }`, labels, assignee, parent, children, updatedAt, url. Map `state.type` per spec §4.3 (triage/backlog/unstarted → todo; started → in-progress; completed → done; canceled → canceled).
- Batched refresh: one query for all bound identifiers.
- `listAssigned`: `viewer.assignedIssues`, excluding completed/canceled, optionally filtered by the default team.
- **Verify the field names against Linear's current GraphQL schema before building.**

### Verify
- Unit tests with fixtures: parseRef, status mapping, children, checklist extraction.
- `npm run lint && npm run typecheck && npm test`

### Lifecycle
0.27.0. Push → in-review.

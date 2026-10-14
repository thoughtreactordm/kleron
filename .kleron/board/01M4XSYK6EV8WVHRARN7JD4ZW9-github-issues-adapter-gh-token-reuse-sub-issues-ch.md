---
taskId: 01M4XSYK6EV8WVHRARN7JD4ZW9
title: 'GitHub Issues adapter (gh token reuse, sub-issues, checklist)'
status: backlog
priority: medium
labels:
  - kanban
  - pm-linking
  - github
  - 0.27.0
workstream: WS30
workstreamId: WS30-10
dependsOn:
  - 01M4XSY2SQFA0DNTKZXJ24QH5R
effort: medium
order: 165
created: '2026-10-14T18:14:18.060Z'
updated: '2026-10-14T18:14:18.060Z'
---
**Goal:** A read-only GitHub Issues provider. Spec: [[spec-kanban-upgrades]] §4.1, §4.3, §5.

### Scope
- `parseRef`: `https://github.com/<owner>/<repo>/issues/<n>`, `owner/repo#n`, and bare `#n` (resolved against the project default repo, inferred from the git remote). Key: `owner/repo#n`; scope: `owner/repo`.
- Auth: setting `kanban.integrations.github.useGhCli` (default true, `'ungated'`). Get the token from `gh auth token` via the shared `resolveExecutable()`, with a PAT fallback in `SecretsService`. `authStatus` explains which source is used and gives a remedy (`gh auth login`).
- `fetch` via GraphQL: title, body (markdown), state + stateReason, issue type, assignees, parent issue, sub-issues (summaries), updatedAt. Map status per spec §4.3 (open → todo; closed+completed → done; closed+not_planned/duplicate → canceled). `statusName` is a human label.
- Batched refresh: one GraphQL `nodes(ids:)` query for all bound issues.
- `listAssigned`: open issues assigned to the viewer, scoped to the default repo when set.
- **Verify against current GitHub docs before building:** sub-issue and issue-type field names, and whether they still need `GraphQL-Features` headers.

### Verify
- Unit tests with recorded fixtures: parseRef variants, status mapping, sub-issue mapping, checklist extraction.
- Manual: bind a real issue in Kleron's repo; status and sub-issues show.
- `npm run lint && npm run typecheck && npm test`

### Lifecycle
0.27.0. Push → in-review.

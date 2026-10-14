---
taskId: 01M4XSZTM596PYK2Q2QX5FDSY7
title: 'Refresh on focus (TTL), external status badges, archive suggestion'
status: backlog
priority: medium
labels:
  - kanban
  - pm-linking
  - 0.27.0
workstream: WS30
workstreamId: WS30-16
dependsOn:
  - 01M4XSYC0157149BTPXD2N75TZ
effort: medium
order: 171
created: '2026-10-14T18:14:58.435Z'
updated: '2026-10-14T18:14:58.435Z'
---
**Goal:** Keep bound tickets reasonably fresh without background polling, and prompt cleanup when they close. Spec: [[spec-kanban-upgrades]] decisions D7, D13, §8 flows 4–5.

### Scope
- **Refresh triggers:** Kanban panel focus, or a bound card or workstream gaining focus, when the cache is older than `kanban.integrations.refreshTtlMinutes`; a manual **Refresh** action (toolbar + palette command `kanban:refresh-tickets`). Batched per provider through `PmService`. No intervals.
- **Badges:** the workstream status category (color per category; vendor `statusName` in the tooltip) on Streams view group headers, board workstream chips and the Manage Workstreams rows. A stale snapshot shows a muted "as of <time>".
- **Archive suggestion:** when the ticket's category is `done`/`canceled` **and** all of the workstream's cards are done, the row and group header show a subtle **Archive** affordance. Nothing auto-archives (D7).
- Transient refresh failures stay quiet (stale badge); auth failures report once (errorStrategy).

### Verify
- Close a bound ticket externally → refocus the Kanban panel after the TTL → the badge flips to done. When local cards are all done, Archive is offered.
- No network calls while the panel is unfocused.
- `npm run lint && npm run typecheck`

### Lifecycle
0.27.0. Push → in-review.

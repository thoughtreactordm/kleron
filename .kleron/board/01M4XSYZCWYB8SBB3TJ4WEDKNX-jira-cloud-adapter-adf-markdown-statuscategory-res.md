---
taskId: 01M4XSYZCWYB8SBB3TJ4WEDKNX
title: 'Jira Cloud adapter (ADF → markdown, statusCategory + resolution)'
status: backlog
priority: medium
labels:
  - kanban
  - pm-linking
  - jira
  - 0.27.0
workstream: WS30
workstreamId: WS30-12
dependsOn:
  - 01M4XSY2SQFA0DNTKZXJ24QH5R
effort: high
order: 167
created: '2026-10-14T18:14:30.554Z'
updated: '2026-10-14T18:14:30.554Z'
---
**Goal:** A read-only Jira Cloud provider. Spec: [[spec-kanban-upgrades]] §4.1, §4.3, §5, §10.

### Scope
- `parseRef`: `https://<site>.atlassian.net/browse/<KEY-n>` (also `…?selectedIssue=KEY-n`), and bare `KEY-n` when the project default provider is Jira. Scope: site host.
- Auth: Basic auth with site + email (settings `kanban.integrations.jira.site`, `.email`, both `'ungated'`) + API token in `SecretsService` (`pm.jira.apiToken`). `authStatus` calls `/rest/api/3/myself`.
- `fetch` via REST v3 `/issue/{key}?fields=summary,description,status,resolution,issuetype,assignee,parent,subtasks,updated`.
  - Status per spec §4.3: `statusCategory.key` new → todo, indeterminate → in-progress, done → done, **unless** the resolution is Won't Do / Duplicate / Cannot Reproduce → canceled.
  - **ADF → markdown** converter: paragraph, heading, bullet/ordered lists, taskList/taskItem (feeds the checklist), codeBlock, inline code/strong/em, link, mention/emoji as text. Unknown nodes degrade to their text content.
- Batched refresh: `/search/jql` with `key in (…)`.
- `listAssigned`: JQL `assignee = currentUser() AND statusCategory != Done`, optionally scoped to the default project.
- Jira Data Center is out of scope (different auth and URL shape).
- **Verify against current Atlassian docs:** search endpoint (the `/search` → `/search/jql` migration) and API token scope requirements.

### Verify
- Unit tests: ADF converter fixtures (incl. unknown nodes), status/resolution mapping, parseRef.
- `npm run lint && npm run typecheck && npm test`

### Lifecycle
0.27.0. Push → in-review.

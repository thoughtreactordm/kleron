---
taskId: 01M4XSZ4VWXRKRKCA4B6CVHVZX
title: Settings → Kanban → Integrations + per-project defaults
status: backlog
priority: medium
labels:
  - kanban
  - pm-linking
  - settings
  - 0.27.0
workstream: WS30
workstreamId: WS30-13
dependsOn:
  - 01M4XSY2SQFA0DNTKZXJ24QH5R
effort: medium
order: 168
created: '2026-10-14T18:14:36.154Z'
updated: '2026-10-14T18:14:36.154Z'
---
**Goal:** Where users connect providers and set per-project defaults. Spec: [[spec-kanban-upgrades]] decision D11, §6, §8 flow 1.

### Scope
- **Integrations** section in `SettingsKanban.vue`, one row per provider (GitHub, Linear, Jira Cloud), following the `SettingsAccounts.vue` row pattern: icon, name, `UBadge` status from `PmService.authStatus`, remedy text, and a **Test connection** button.
  - GitHub: the `useGhCli` switch, plus a PAT `SecretInput` shown when it is off or gh is unavailable.
  - Linear: API key `SecretInput`.
  - Jira: site, email, API token `SecretInput`.
- **Per-project defaults** (stored with the other project-scoped settings): default provider + scope (GitHub repo inferred from the git remote, editable; Linear team; Jira project key). Used by bare-key `parseRef` and the "My issues" picker.
- Every key has a computed getter/setter, a control, a description and a metadata tier (spec §6).
- Credential failures surface through `notifyError` with an **Open settings** action that deep-links here.

### Verify
- Enter valid and invalid credentials for each provider: the status badge and remedy are correct.
- Per-project defaults are isolated between two projects.
- `__tests__/modes.test.ts` passes.
- `npm run lint && npm run typecheck`

### Lifecycle
0.27.0. Push → in-review.

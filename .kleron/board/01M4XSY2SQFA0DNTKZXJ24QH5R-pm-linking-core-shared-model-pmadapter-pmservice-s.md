---
taskId: 01M4XSY2SQFA0DNTKZXJ24QH5R
title: >-
  PM linking core: shared model, PmAdapter, PmService, snapshot cache, link-only
  adapter
status: backlog
priority: high
labels:
  - kanban
  - pm-linking
  - 0.27.0
workstream: WS30
workstreamId: WS30-8
effort: high
order: 163
created: '2026-10-14T18:14:01.269Z'
updated: '2026-10-14T18:14:01.269Z'
---
**Goal:** The vendor-neutral foundation for reading external tickets. Spec: [[spec-kanban-upgrades]] §4.3, §5 (decisions D8, D9, D13).

### Scope
- `src/shared/pm.ts`: `PmProviderId`, `PmStatusCategory`, `PmRef`, `PmChecklistItem`, `PmItemSummary`, `PmItemSnapshot` exactly as in spec §5, plus `PmProjectDefaults`.
- `src/main/services/pm/types.ts`: the `PmAdapter` interface (`parseRef` is pure with no network; `fetch`; optional `listAssigned`; `authStatus`).
- `PmService` (main):
  - adapter registry; `resolve(input)` tries each adapter's `parseRef` (specific providers before link-only)
  - `get(ref, { maxAgeMs })` with the TTL from `kanban.integrations.refreshTtlMinutes`, and batched refresh per provider
  - errors per `src/shared/errorStrategy.ts`: offline/5xx → transient, so keep the stale snapshot quietly; auth failures → persistent, reported once with remedy text for an **Open settings** action
- **Snapshot cache in per-project SQLite** (beside the task ↔ worktree bindings), keyed by provider + key. Not in `workstreams.json`, which avoids watcher churn.
- Shared checklist parser (markdown `- [ ]` / `- [x]` → `PmChecklistItem[]`) for adapters to reuse.
- **Link-only adapter:** `parseRef` accepts any http(s) URL (key = user label or hostname/path tail); `fetch` returns `statusCategory: 'unknown'` with an empty body.
- IPC + preload: resolve, get and refresh channels.
- Settings: `kanban.integrations.enabled` (tier `{ min: 'nimble' }` // ticket linking is a dev workflow) and `kanban.integrations.refreshTtlMinutes` (`'ungated'` // sub-setting of integrations), wired into `SettingsKanban.vue`.
- Keep `PmService` electron-free where tests reach it (see memory: Vitest has no electron stub).

### Verify
- Unit tests: `resolve` precedence, TTL cache hit/miss, transient vs persistent error classification, checklist parsing, link-only round trip.
- `npm run lint && npm run typecheck && npm test`

### Lifecycle
0.27.0. Blocks the adapter, binding and settings cards. Push → in-review.

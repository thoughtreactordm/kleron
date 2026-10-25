---
taskId: 01M5T1BBW99CJYJ547XQG0TFP3
title: 'FamiliarHost, store and familiar.* settings'
status: in-progress
priority: high
labels:
  - familiar
  - architecture
workstream: WS31
workstreamId: WS31-7
effort: medium
order: 3
created: '2026-10-25T17:22:20.679Z'
updated: '2026-10-25T18:22:21.797Z'
---
**Goal:** Stand up `src/main/familiar/`: the host that owns Familiar's lifetime, its SQLite store, and the settings that switch it on. Freeze the TypeScript data shapes here so the RunEngine, approvals and panel cards can build against them in parallel. Spec: [[spec-familiar]] D2, D3, D12, §5.1, §5.3, §5.10 (settings and tier metadata), §8.

### Scope
- **`FamiliarHost`:**
  - It receives its dependencies as constructor arguments: the executor registry, usage service, secrets, worktree service and a broadcast tap.
  - It never imports the renderer, so P5 can build it without a window.
  - Start it when `familiar.enabled` turns on, and dispose it when it turns off or the app quits.
  - Disabling parks running runs and keeps the store (§8).
- **Store:**
  - The database is `userData/familiar/familiar.db`, with migrations under `src/main/familiar/sql/`, following `routeLogDb.ts`.
  - Tables per §5.3: `familiar`, `mandates`, `goals`, `runs`, `run_events`, `approvals`, `notes`, `ledger`, `briefs`.
  - Add typed repository functions for each table.
  - Also add an append-only writer for `userData/familiar/audit.jsonl`.
- **Shared types** in `src/shared/familiar/`: `Mandate` (kind, projectRoot, status, schedule, allowance, routing profile, tier overrides), `Run` and `RunState`, `Approval`, `InboxItem`, `ActionClass` and `Tier`. Coordinate with the PolicyGate card on `ActionClass` and `Tier`.
- **IPC:** read-only `familiar:*` handlers (status, mandates, runs, inbox), plus a broadcast channel for changes. The renderer only reads and sends decisions (§5.1).
- **Settings** (in `src/shared/settings/schema.ts`):
  - Keys: `familiar.enabled` (default false), `familiar.name`, `familiar.role`, `familiar.maxConcurrentRuns` (2), `familiar.defaultDailyCapUsd` (1.00) and `familiar.runTimeoutMinutes` (10).
  - Tier metadata: `familiar.enabled` gets `{ min: 'advanced' }` (D12). Every sub-setting is `'ungated' // sub-setting of familiar.enabled`. Record the calls in [[spec-experience-modes]]' tier table.
  - Settings UI: a Familiar section in the matching tab in `src/renderer/src/components/settings/`, with a computed getter and setter, a template control and a description for each key, built with Nuxt UI.
- **First enable** asks for the name and role (§8). A plain settings form is enough here; the chat-based mandate draft comes later.

### Out of scope
- RunEngine, gate wiring and the FamiliarPanel. This card only provides the shapes and IPC they build on.

### Verify
- Migration test: a fresh database gets every table, and re-running migrations is a no-op.
- Repository round-trip tests for mandates, runs and approvals.
- `__tests__/modes.test.ts` passes with the new keys.
- Turning `familiar.enabled` on and off starts and disposes the host, and nothing runs while it's off.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into `0-27-0/integration`. Push, then In Review.

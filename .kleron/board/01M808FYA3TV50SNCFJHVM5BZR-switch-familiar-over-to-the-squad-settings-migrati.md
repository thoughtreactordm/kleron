---
taskId: 01M808FYA3TV50SNCFJHVM5BZR
title: >-
  Switch Familiar over to the squad: settings migration, old panel and approvals
  retired
status: in-progress
priority: medium
labels:
  - familiar
  - squad
  - p1
  - settings
workstream: WS37
workstreamId: WS37-15
dependsOn:
  - 01M808F1V3GKEBVJ89QZ8B6PV2
  - 01M808ENCZDPW0WMM9W4ZXY931
  - 01M808FPPQCVPRM2J7ZY42MGG5
effort: high
order: 0
created: '2026-11-21T23:54:00.896Z'
updated: '2026-11-22T20:18:58.690Z'
---
[[spec-familiar-squad]] §10.1, §11 (U11, U13, R16).

P1 ends with the squad as *the* Familiar. Deleting the old engine's code is P3. This card stops it running and removes it from view.

## Do
- **Migrate settings per §10.1:**
  - Keep the master switch, tray and login behaviour, the GitHub token, link previews, desktop notifications, ntfy and the connector transport.
  - Convert concurrency, the cap (daily becomes weekly), the job timeout, retries and the brief schedule (into `cid.md`).
  - Drop the rest, with a migration in `migrate.ts`.
  - Old notification toggles collapse into one event set: needs you, brief, done, stuck.
- **Retire the old Familiar:**
  - `familiar.enabled` now starts the **squad host**, not `RunEngine`.
  - The old engine no longer starts.
  - Its data is dropped, not migrated (U11).
- **Remove from the UI:** the Familiar panel and its picker entry (U13), the old approval and inbox items in Needs you, `HubFamiliar`, `FamiliarGlyphButton` and the old onboarding step.
- **Keep:** the avatar system, the Discord/ntfy transports and the notifier, which the squad uses (P2 wires Discord and ntfy to squad events).
- Check `modes.test.ts`, palette commands and shortcuts that referenced the old panel.

## Done when
- A profile from before the switch launches into the squad with its kept settings converted and nothing of the old Familiar visible or running.
- `npm run lint && npm run typecheck` and the test suite pass.

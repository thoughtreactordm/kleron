---
taskId: 01M8QY1D1421EMFBE3RBTXQ7VW
title: 'Squad: caps and pings generated from metadata, one allowance setter'
status: backlog
priority: medium
labels:
  - settings
  - squad
workstream: WS45
workstreamId: WS45-22
dependsOn:
  - 01M8QY18HB84MATQTWQ64PVGH6
order: 61
created: '2026-12-01T04:33:05.058Z'
updated: '2026-12-01T04:33:05.058Z'
---
Implements [[spec-settings-squad]] **SQ7, SQ8**.

**Scope**
- Caps and Pings render from the metadata `squad` group with `vis()`, `label()` and `desc()`, like other tabs. Remove `CAP_KEYS`, `PING_KEYS` and the `META` object from `SettingsSquad.vue`.
- Every cap is a `UInputNumber` with its clamp. Blank input resets to the default instead of being dropped (`setNumber` today ignores blank/NaN silently).
- `familiar.squad.allowanceUsdPerWeek`: the Caps row, `SquadMeet.vue` (activate modal) and `hub/RaiseAllowancePopover.vue` write through one setter and share label and clamp from metadata.

**Done when:** no hand-listed key arrays remain, the three allowance editors agree on bounds and label, and blank input resets. Lint, typecheck and tests pass.

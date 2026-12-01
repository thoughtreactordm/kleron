---
taskId: 01M8QD0MPQW9CA9NE71QHEKTRV
title: >-
  Routing: profile list with default star, drill-in profile page, budgets move
  to Delegation
status: in-review
priority: medium
labels:
  - settings
  - routing
workstream: WS45
workstreamId: WS45-12
dependsOn:
  - 01M8QD0DGRPEM024TMWW6Z7FQ7
order: 5
created: '2026-11-30T23:35:34.358Z'
updated: '2026-12-01T01:19:45.532Z'
---
Implements `spec-settings-routing` **RS1–RS7, RS14, RS15** and the unnumbered defaults in that spec.

**Scope**
- `SettingsRouting.vue`: the Smart routing switch first, then a Profiles `UTable` with no header row and clickable rows (RS4). The star sets the default, replacing the `activeProfile` dropdown and the profile tabs (RS5).
- Opening a profile drills in through the WS45-11 shell (RS3, RS6, RS6a, RS6b). Name and description are ordinary `UFormField` rows, and name errors use `error`. The `⋯` menu holds Duplicate and Delete (with a confirm).
- Section order inside a profile follows RS7. Leave a placeholder for Try a route (WS45-14). Keep the existing ladder UI until WS45-13 replaces it.
- Remove the read-only policy table (RS1). Try a route replaces it in WS45-14, and the integration branch ships as one unit.
- Move `sessionBudgetUsd`, `dailyBudgetUsd` and `exposePreviewTool` to `SettingsDelegation.vue`, and remove "All Profiles" (RS2). Update `metadata.ts` section mapping.
- Per-profile search matches drill in and scroll to the row (RS14). Profiles stay editable while routing is off, with a note and no dimming (RS15). Keep the "Delegator is off" alert.
- Put the "Profiler unsure" checkbox back on `UCheckbox` now that RS0 is in. Fix the bare `catch {}` in `loadStatus` per the error-handling rules.

**Done when:** you can star, create, rename, duplicate and delete profiles end to end, and the budgets show on the Delegation tab. Lint, typecheck and tests pass.

---
taskId: 01M8R2NSPBH67S9S9BWQCYFPFD
title: >-
  Add settingModel(key) in useSettingsFields.ts & eliminate ~206 settings
  computed wrappers
status: in-progress
priority: low
labels:
  - hardening
  - dry
  - gated
workstream: WS47
workstreamId: WS47-9
workstreamDependsOn:
  - WS45
order: 2
created: '2026-12-01T05:54:07.688Z'
updated: '2026-12-01T20:10:07.089Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream B → B6, last bullet (placeholder `MOD-9`, D9).

**Gated on WS45 merging.** `ws45/integration` was merged into `0-28-3/integration` in `1aef5a6b`. Confirm the WS45 cards are done before you touch WS45-owned tabs (`SettingsRouting`, `SettingsProviders*`, `SettingsOllamaModels`, `SettingsLanguageServers*`, `SettingsStorage*`, `SettingsWidgets*`). Flat non-WS45 tabs (`SettingsEditor`, `SettingsChat`, `SettingsTerminal`, `SettingsKanban`) can go first either way.

## Scope
- Add `settingModel(key)` to `src/renderer/src/composables/useSettingsFields.ts`: a typed getter/setter computed keyed off the settings schema.
- Replace the ~206 hand-written computed wrappers across the settings tabs.
- Update the AGENTS.md § Settings UI guidance ("computed getter/setter") to point at `settingModel`.

## Done when
Every tab reads and writes the same keys as before, including overrides and mode defaults. Lint, typecheck and tests pass.

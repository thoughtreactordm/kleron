---
taskId: 01M8QD2550ZWF1HRMJ8SSFTTYH
title: >-
  Workstreams "This project" overrides: per-field partial config, no Save, Reset
  all confirms
status: in-review
priority: medium
labels:
  - settings
  - kanban
  - overrides
  - migration
workstream: WS45
workstreamId: WS45-20
dependsOn:
  - 01M8QD1VECMC74PHZ6B3N7E8DN
order: 7
created: '2026-11-30T23:36:23.966Z'
updated: '2026-12-01T04:15:59.014Z'
---
Implements `spec-settings-overrides` **OV5–OV7** and the spec's Storage change. This is the riskiest card in the phase because it changes what is written to `.kleron/workstreams.json`.

**Scope**
- Storage: the project config becomes partial. `workstreamSetProjectConfig` (main) accepts `Partial<WorkstreamConfig> | null`, and effective config is global merged with the project's set fields. Migrate the existing full-config files by dropping any field that equals global. `projectOverrideActive` means "at least one field set". A project value that was pinned to match global now follows global changes; the spec accepts this edge case. (No CHANGELOG: the repo doesn't keep one.)
- The Kanban tab gets a "This project" group, built from WS45-19's `OverrideField`, shown only when Workstreams and Allow project overrides are both on (OV5). This replaces `SettingsWorkstreamProjectOverride.vue`'s switch, Save button, clear modal and dirty state.
- Type name, tag initial, numbering and require-a-workstream each override and save on their own. Text fields use a short debounce (OV6). A single ↺ doesn't confirm, but "Reset all" does.
- Validation (OV7): the initial is trimmed, and an empty initial resets. The type name must be non-empty after trimming, or it resets. Errors go through `UFormField` `error`.
- Tests: migration from a full config, merge with global, and validation resets.

**Done when:** each field can be overridden and reverted on its own, old project files load with the same effective values, and the board's tags and numbering follow. Lint, typecheck and tests pass.

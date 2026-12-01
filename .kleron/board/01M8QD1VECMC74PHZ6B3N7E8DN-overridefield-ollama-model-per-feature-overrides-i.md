---
taskId: 01M8QD1VECMC74PHZ6B3N7E8DN
title: >-
  OverrideField + Ollama "Model per feature" overrides inheriting the starred
  model
status: in-review
priority: medium
labels:
  - settings
  - components
  - ollama
  - overrides
workstream: WS45
workstreamId: WS45-19
dependsOn:
  - 01M8QD1PD38V26GQXYQMT2WB32
order: 8
created: '2026-11-30T23:36:14.026Z'
updated: '2026-12-01T03:58:42.132Z'
---
Implements `spec-settings-overrides` **OV1–OV4**.

**Scope**
- `OverrideField` in `src/renderer/src/components/settings/` (OV1): a `UFormField` plus a fixed-width trailing slot. When the value is inherited, it shows the muted value and a "Default" or "Global" source label with a tooltip. When the user has set it, it shows the value and a ↺ revert button, matching the revert pattern in `TokenEditorRow`. No extra switches.
- An override equal to the inherited value is dropped instead of stored (OV2). Inherited hints and derived examples update live from effective values (OV3).
- OV4: Ollama "Model per feature" gets one `OverrideField` each for Tab naming and Commit drafts. Both inherit the starred model and are stored in `ollama.models`. Remove the blank "Uses default model" item. It sits below the inventory, beside the loop rows from WS45-18.
- Unit-test the drop-when-equal and revert behaviour.

The mock (`scripts/mocks/settings-overrides/OverrideField.vue`) is local-only and worktrees won't have it, so build from the spec.

**Done when:** setting a feature model, reverting it and setting it equal to the starred model all store the right thing, and the hints follow when the star changes. Lint, typecheck and tests pass.

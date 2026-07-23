---
taskId: 01KXXP7M4CQQGNW7VD2631E2F5
title: LM-02 · Ouro settings schema + settings tab
status: in-progress
priority: medium
labels:
  - foundations
  - settings
workstream: WS13
workstreamId: WS13-2
effort: low
order: 1
created: '2026-07-19T17:19:26.859Z'
updated: '2026-07-23T22:02:54.396Z'
---
**Phase 0 — Foundations.**

**Intent:** Surface Ouro defaults, per the standing "ship settings/palette/shortcuts with the feature" policy.

**Touch:**
- `src/shared/settings/schema.ts` — keys: default `maxIterations`, global token & cost budget caps, guard judge model id, notify/alarm prefs.
- new `src/renderer/src/components/settings/SettingsOuro.vue` — computed getter/setter + descriptions (schema alone does NOT surface in UI, per CLAUDE.md).

**Reuse:** mirror an existing tab (e.g. `SettingsLayout.vue`); consume via `useSettingsStore`. Reka Select needs a sentinel, not `value:''` (per reka-select memory).

**AC:** keys read/write; controls visible in Settings; typecheck clean.

⚠ shared-file: serialize vs any other card editing `settings/schema.ts`.

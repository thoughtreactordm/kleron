---
taskId: 01M7WQWEER918JKY6JGAC1D4M0
title: 'Widget SDK v2: model access, selection, panel params, space info'
status: done
priority: medium
labels:
  - p3
workstream: WS3
workstreamId: WS3-18
dependsOn:
  - 01M7WQVKYG7PM12QM5HKAN4DDB
  - 01M7WQW1YR30HY8MMEM5PWHXFV
branch: vivi/ws3-18-widget-sdk-v2-model-access-selection
prUrl: 'https://github.com/thoughtreactordm/kleron/pull/19'
order: 27
created: '2026-11-20T15:06:01.558Z'
updated: '2026-12-06T23:47:42.433Z'
---
Spec: [[spec-widget-sdk-inspectors]] (§4.4, W2, W6, W7, W8).

Bespoke widgets join the same model as the inspector. `apiVersion: 2` is additive: v1 widgets keep working unchanged.

## Scope
- Manifest v2 in `src/shared/widgets.ts` and `validateWidgetManifest`: permissions `model.read: string[]` and `model.write: string[]` (type ids). Unknown type ids are a load warning, not a failure (the type may be added later).
- SDK members (`widgetSdk.ts`), dispatched in `widgetCapabilities.ts` with grants re-derived in main:
  - `kleron.model.types()`, `.query(q)`, `.get(ref)`, `.write(ref, patch)` (schema-validated in main)
  - `kleron.model.subscribe(typeId, cb)` → pushed as `host:model-change`
  - `kleron.select(ref)` → an `entity` context card (same path as the inspector)
  - `kleron.panel.params` and `onParams(cb)`
  - `kleron.space`: `{ id, name }` only, never a path
- Multi-instance panel widgets: honor `panel.singleton: false`, mint `widget:<id>:<n>` with params persisted in the Dockview snapshot. Decide whether instances share one iframe or get one each, and record why in the spec.
- Consent copy (from the consent card) covers the new permissions.

## Done when
- Unit tests: v2 validation, grant checks for each `model.*` call, v1 widgets unaffected.
- A sample v2 widget lists fixture records, writes one, and selects one into chat in the dev instance.

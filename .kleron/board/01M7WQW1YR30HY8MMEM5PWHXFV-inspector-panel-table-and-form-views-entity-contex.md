---
taskId: 01M7WQW1YR30HY8MMEM5PWHXFV
title: 'Inspector panel: table and form views, entity context cards'
status: done
priority: high
labels:
  - p2
workstream: WS3
workstreamId: WS3-16
dependsOn:
  - 01M7WQVV5YCVPM43HJ8V7QBNW3
prUrl: 'https://github.com/thoughtreactordm/kleron/pull/17'
order: 25
created: '2026-11-20T15:05:48.758Z'
updated: '2026-12-06T23:07:27.259Z'
---
Spec: [[spec-widget-sdk-inspectors]] (§4.2, W1, W6, W7, W11).

A built-in, generic inspector over any declared model type. In-process Vue and Nuxt UI, not a widget.

## Scope
- New panel kind `inspector`: `multiInstance`, params `{ typeId, recordId?, view: 'table' | 'form' }`, persisted in the Dockview snapshot. Register it in `PANEL_METADATA`, `PanelHost.vue` and `PopoutShell.vue`. Opens go through `resolvePosition`.
- Table view: `UTable` with columns from the schema, sort, filter and row selection.
- Form view: `UForm` generated from JSON Schema. Constructs on the P0 fallback list use a CodeMirror JSON field.
- Selection: new `entity` context card type in `src/shared/contextCards.ts` carrying a `RecordRef`. Selecting a row produces one, and rows support drag-to-chat.
- Live updates from `model:changed`. If the record open in the form changes underneath the user, show a conflict prompt (reuse the Prose agent-edit pattern).
- Standing policy: `panels.enabled.inspector` (`minTier: 'advanced'`, in `metadata.ts` and the `spec-experience-modes` tier table), its control in `SettingsLayout.vue`, palette entries "Open inspector…" and "Inspect type…", and a shortcut.
- Nuxt UI semantic utilities only; no scoped CSS.

## Done when
- The P0 web-app fixture is browsable and editable in table and form views in the dev instance.
- A selected row becomes a chat context card and drags into chat.
- An edit made on disk shows up live; editing the same record shows the conflict prompt.

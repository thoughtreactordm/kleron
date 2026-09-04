---
taskId: 01M1PD3PWPSFDE1YY41QRBDA05
title: 'Explorer multi-root: root sections and per-root state'
status: in-review
priority: medium
labels:
  - explorer
  - workspace
workstream: WS19
workstreamId: WS19-11
dependsOn:
  - 01M1PD2Z2FD5VCNHHB97P7EYQG
  - 01M1PD3FCE482302MTNX2R5GNM
effort: high
order: 1
created: '2026-09-04T14:28:07.701Z'
updated: '2026-09-04T21:49:20.295Z'
---
`FileExplorer.vue` reads one root, derives its header from `getProjectFolderName()`, and `provide()`s a single global `expandedPaths` Set to the whole tree.

## Work

- **Header** shows the **workspace name**. With one folder it shows the folder name — visually identical to today.
- **Root sections**: with ≥2 folders each root renders as a collapsible section header (name, git branch, unavailable badge from WS19-9). With exactly one folder there is **no section wrapper** — the tree renders flat, as now. This matters: the single-folder case must not regress into looking nested.
- **Per-root state**: `expandedPaths`, `rootNodes` and the `refreshDir` invalidation signal all become keyed by root id. `activeFilePath` stays **global** — one file is active across the workspace.
- **Add Folder** affordance in the header, alongside the existing `InsightsPopover` button.

## Unchanged

Drag/drop and context menus. `ContextCard` already carries an absolute path, so nothing downstream cares which root a file came from.

## Verify

Two folders both render and expand independently; expansion state in one doesn't disturb the other. Single-folder Explorer is pixel-identical to before. `npm run lint && npm run typecheck`.

Spec §5 — `.kleron/wiki/spec-workspaces.md`

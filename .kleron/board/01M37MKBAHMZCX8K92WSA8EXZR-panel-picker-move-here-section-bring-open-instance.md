---
taskId: 01M37MKBAHMZCX8K92WSA8EXZR
title: >-
  Panel picker "Move here" section: bring open instances from other groups
  without dragging
status: in-review
priority: medium
labels:
  - layout
  - panels
  - picker
workstream: WS9
workstreamId: WS9-13
dependsOn:
  - 01M37M8BYV7B9N9W92BF8WANKA
effort: medium
order: 3
created: '2026-09-23T17:21:47.344Z'
updated: '2026-09-23T19:43:46.434Z'
---
**Goal:** When "+" is pressed on a group, list the live multi-instance panels docked in *other* groups so one click (or Enter) moves them here. That skips the drag. Spec: [[spec-panel-picker]] D13 (plus D5/D6 for how it fits with the rest).

### Scope
- **MRU state.** Add `panelMru: string[]` to the layout store.
  - Update it in the existing `onDidActivePanelChange` hook, alongside `activePanelId`.
  - Prune it on panel removal and cap it at about 50.
  - Keep it in memory only: don't persist it, and don't let it touch layout saves.
- **Catalog.** `usePanelCatalog` returns a separate `movable` list, kept apart from the numbered static catalog so it never affects 1–9.
  - Include panels whose kind is `multiInstance`: terminal groups, `chat:<convId>`, editor/wiki/artifact/media instances and dynamic timers.
  - Only include a panel if it's docked in a group other than this one, `panelCapabilities(role, mode).movable` is true, and it isn't popped out.
  - Exclude singletons and widgets; D5's `Open` badge rows already cover them.
  - Sort by MRU.
- **UI.** Add a **Move here** group between Editors and Panels, and omit it when empty.
  - Row label is the live `panel.api.title`, with the kind icon.
  - The suffix shows the source location: the edge side, or "with <front tab title>".
  - Rows get a muted move icon and no number.
  - Show the top 5 when the query is empty, with a footer hint when more exist. Search matches every eligible panel.
- **Select** → `movePanelToGroup(panelId, groupId)` (added in WS9-11), then focus the panel. Check what happens when the move empties the source group, especially for edge groups; reuse the existing edge-group handling rather than inventing new logic.

### Verify
- Unit tests (electron-free, [[vitest-no-electron-stub]]) cover:
  - eligibility: this group, a non-movable chat zone, popped out, singleton excluded
  - MRU ordering and pruning
  - the cap
- In the live app:
  - open two terminals and an editor file across groups, then press "+" on another group; the rows are listed with correct titles and sources
  - Enter moves the top row here and focuses it
  - moving the last panel out of an edge group behaves
  - numbers 1–9 are unchanged whether or not the section shows
- Screenshot it. `npm run lint && npm run typecheck` green.

### Lifecycle / sign-off
Push → in-review. Needs human GUI verification.

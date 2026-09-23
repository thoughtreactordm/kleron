---
taskId: 01M37M80FAGRGRPE5CCKR5E89K
title: >-
  Panel catalog composable: Editors/Panels/Widgets taxonomy, stable order, 1–9
  numbering
status: in-review
priority: medium
labels:
  - layout
  - panels
  - picker
workstream: WS9
workstreamId: WS9-10
effort: medium
order: 0
created: '2026-09-23T17:15:35.785Z'
updated: '2026-09-23T18:52:27.621Z'
---
**Goal:** Pull the add-panel list logic out of `PanelTabAdd.vue` into one pure, testable composable that yields the categorized, ordered, numbered catalog the new picker renders. Spec: [[spec-panel-picker]] § Taxonomy, D2–D6, D9, § Architecture.

### Scope
- New `src/renderer/src/composables/usePanelCatalog.ts` (`containerApi`, `groupId`) → `computed` list of `{ id, kind: 'editor'|'panel'|'widget', label, icon, keywords, openState: 'closed'|'open'|'here', shortcut?, number?, spawn() }`.
  - **Editors** = `multiInstance && !internal`, ordered by an explicit `EDITOR_ORDER` (chat, terminal, editor, wiki, artifact, media). Labels read `New <Title>` (no "Panel" suffix).
  - **Panels** = `!multiInstance && !internal`, in `PANEL_METADATA` order, followed by enabled wellbeing dynamic timers (`timer-<id>`).
  - **Widgets** = enabled `widgetStore.activeWidgets` that have a panel surface (`widgetHasPanelSurface`).
  - Docked Panels/Widgets **stay listed**, with `openState` of `'open'` or `'here'` (D5). Nothing is filtered out, so positions stay stable.
  - `number` 1–9 is assigned to the first nine entries of the full list in order, across group boundaries.
  - `shortcut` is resolved via `useShortcuts().resolve` for the existing `<id>.toggle` / `panel:focus-*` bindings where one exists (D10).
- **Fix the duplicate entry:** multi-instance kinds must no longer appear as closed singletons (today "Editor" and "New Editor Panel" both show).
- Move the spawn functions (`addPanelSplit`, `addDynamicTimerPanel`, `addWidgetPanelHere`, `addInstancePanelHere`) into the composable. Fold their duplicated "focus if docked, else `addPanel` within the active panel" code into one helper.
- Add optional `keywords?: string[]` to `PanelMeta` in `src/shared/panels.ts` and seed aliases (terminal: shell/console/pty, editor: code/file, kanban: board/tasks/cards, git: source control/scm, insights: devtools/network/console, …).
- No new store and no new category flag. Category is derived from `multiInstance`. Ignore the legacy `singleton` flag.

### Verify
- Vitest unit tests cover:
  - category assignment
  - editor order
  - numbering stays stable when a singleton opens or closes
  - timers are appended after built-ins
  - a widget whose manifest has no panel surface is excluded
  - `openState` resolves correctly for this group, another group, and closed
- Keep the test-reached code free of electron imports ([[vitest-no-electron-stub]]).
- `npm run lint && npm run typecheck` green.

### Lifecycle / sign-off
Logic-only. Push → in-review. Unblocks the picker UI card.

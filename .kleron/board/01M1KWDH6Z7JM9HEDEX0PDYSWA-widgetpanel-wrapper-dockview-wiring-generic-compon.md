---
taskId: 01M1KWDH6Z7JM9HEDEX0PDYSWA
title: >-
  WidgetPanel wrapper + Dockview wiring — generic component, reparent,
  add-tab/palette
status: in-progress
priority: high
labels:
  - widgets
  - layout
  - api
workstream: WS3
workstreamId: WS3-5
dependsOn:
  - 01M1KWD9SZCMXKQWYF4XCX5SVQ
agent: claude-opus-4.8
effort: high
order: 3
created: '2026-09-03T14:57:54.911Z'
updated: '2026-09-04T00:48:49.977Z'
---
**Agent:** _tbd_ (effort: high) · [[panel-widgets-api-design]] Q1 + Q8. One generic Dockview component; no per-widget Vue registration.

**Goal:** Panel-capable widgets dock natively — add-tab menu, command palette, layout persistence, tab drag, pop-out, close — via a single `widgetPanel` component registered once in `PanelHost.vue`.

### Scope
- New `src/renderer/src/components/panels/WidgetPanel.vue` — read `params.widgetId`. Builtin + `flyoutComponent` → render that component full-bleed (Todo without popover chrome). External → reparent the registry iframe to 100% size. Unknown/disabled → empty state like `DynamicTimerPanel.vue:20-25`. **Never** call layout-invalidation.
- `src/renderer/src/components/layout/PanelHost.vue:42-64` — register `widgetPanel: WidgetPanel`.
- Open/focus helper (layout store or `useWidgetPanel.ts`, mirror `useArtifactPanel.ts` / `addDynamicTimerPanel` in `PanelTabAdd.vue:151-170`): id = `widget:<widgetId>` (from WS3-4). If the panel exists → focus; else `api.addPanel({ id, component:'widgetPanel', title, params:{ widgetId }, position })` using `manifest.panel.defaultSlot`.
- `src/renderer/src/components/layout/PanelTabAdd.vue` — third menu group of enabled panel-capable widgets (same pattern as Dynamic Timers `:77-86, :103-110`). Do not add a generic “Widget” item from `PANEL_METADATA.widget`.
- Command palette — per-widget `panel:open-widget-<id>` / Focus commands. Do not use `FOCUS_PANEL_SEEDS` mapped off `PANEL_METADATA.widget` (`commands.ts:168`).
- `WidgetSlot.vue` — if the widget has a panel surface and `widget:<id>` is already open, trigger click focuses the panel instead of opening the flyout. Reparent rules: **one iframe per widget id**. Open panel → iframe leaves flyout/hidden mount; close panel → iframe returns to hidden mount so badges keep updating. Do not clone the iframe.
- Settings `widgets.enabled` — disabled gadget hides from the bar; an already-open panel shows the empty state (do not yank tiles out of a saved layout).

### Out of scope
- `panel.multiInstance` / `widget:<id>:<n>` (deferred).
- WebContentsView host.
- Loader validation (WS3-6).

### Verify
- Todo: bottom-bar badge still works; “Todo” appears in add-tab + palette; opening it docks a panel whose kind is `widget`; reload restores it (does **not** trip `referencesUnknownPanel`).
- Clock / Pokemon do **not** appear in add-tab.
- External panel widget: iframe is the same instance as the gadget (reparent, not duplicate).
- Closing the panel does not unregister the widget.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends WS3-4 (kind + parser must land first). Palette + Settings per M2.5 standing policy. Push → in-review. Design: [[panel-widgets-api-design]] Q1, Q8.

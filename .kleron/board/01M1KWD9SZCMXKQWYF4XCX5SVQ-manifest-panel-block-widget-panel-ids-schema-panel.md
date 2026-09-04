---
taskId: 01M1KWD9SZCMXKQWYF4XCX5SVQ
title: >-
  Manifest panel block + widget: panel ids — schema, PANEL_METADATA.widget,
  parsePanelId
status: in-progress
priority: high
labels:
  - widgets
  - api
  - layout
workstream: WS3
workstreamId: WS3-4
dependsOn:
  - 01M1KWD177PXY08BSKDQQYWGE9
agent: claude-opus-4.8
effort: medium
order: 2
created: '2026-09-03T14:57:47.326Z'
updated: '2026-09-04T00:42:36.417Z'
---
**Agent:** _tbd_ (effort: medium) · [[panel-widgets-api-design]] Q2. Schema + panel-id plumbing only — **no `WidgetPanel.vue`**.

**Goal:** Additive manifest fields for panel surfaces, one `PANEL_METADATA.widget` kind, and `parsePanelId` support for `widget:<id>` so layout restore does not wipe saved layouts (`layout.ts:606-608` `referencesUnknownPanel`).

### Scope
- `src/shared/widgets.ts` — add `WidgetSurface`, `WidgetPanelConfig`, `surfaces?`, `panel?` as specified in the design note (do **not** name it `panelDef`; that collides with `PanelDef` in `panels.ts:59-67`). `type: thin|rich` stays gadget chrome. Default: no `panel` block → gadget only; `panel` present + omitted `surfaces` → `['gadget','panel']`.
- `src/shared/panels.ts` — add `widget: { id:'widget', title:'Widget', icon:'i-lucide-blocks', defaultSlot:'right', multiInstance:true, minWidth:240 }`. `multiInstance: true` makes the **kind** legal for layout helpers; v1 still uses stable ids `widget:<id>`, not `widget-2`.
- `src/shared/panelId.ts` — extend `parsePanelId` like `chat:` (`:33-37`): `widget:<widgetId>` → `{ kind:'widget', instanceId, widgetId }`. Widget ids: `^[a-z][a-z0-9-]*$`, no colons. Export `widgetPanelId(id)` helper.
- Catalog helper (shared or renderer): `panelCapableWidgets(manifests)` → the add-tab/palette consumers in WS3-5. **Do not** seed `FOCUS_PANEL_SEEDS` from `PANEL_METADATA.widget` (`commands.ts:168` would emit a useless “Focus Widget Panel”).
- Builtin Todo (`src/renderer/src/widgets/todoWidget.ts`) — add `surfaces: ['gadget','panel']` + a `panel` block (`defaultSlot:'right', minWidth:280`). Clock and Pokemon stay gadget-only.

### Out of scope
- `WidgetPanel.vue`, `PanelHost` registration, `PanelTabAdd` menu, palette commands that actually open a panel (WS3-5).
- Protocol / bridge (WS3-3 must already be in).

### Why this is its own card
`referencesUnknownPanel` **discards the entire persisted layout** if `PANEL_METADATA[panelKind(id)]` is missing. Dynamic Timers (`timer-${id}` in `PanelTabAdd.vue:154`) already violate this — widgets must not copy that footgun. Land the kind + parser before any panel is spawned.

### Verify
- `panelKind('widget:todo') === 'widget'` and `PANEL_METADATA.widget` is defined → `referencesUnknownPanel` would accept a layout containing `widget:todo`.
- `panelKind('todo')` is still `'todo'` (no false positives).
- Manifest typecheck: a gadget-only clock manifest still typechecks without `panel`.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends WS3-3 (permissions types live in the same `widgets.ts`). Push → in-review. Design: [[panel-widgets-api-design]] Q2, Q8.

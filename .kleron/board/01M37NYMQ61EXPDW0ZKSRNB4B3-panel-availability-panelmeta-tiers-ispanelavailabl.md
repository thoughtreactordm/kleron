---
taskId: 01M37NYMQ61EXPDW0ZKSRNB4B3
title: >-
  Panel availability: PanelMeta tiers, isPanelAvailable guard, filtered
  menus/presets, close-on-disable
status: in-review
priority: high
labels:
  - experience-modes
  - layout
  - panels
workstream: WS24
workstreamId: WS24-2
dependsOn:
  - 01M37NY917H47P08CM6HTA4F7F
effort: high
order: 24
created: '2026-09-23T17:45:25.988Z'
updated: '2026-09-29T14:56:46.495Z'
---
**Goal:** Make panels respect their feature flags. Today **no panel is gated**: `panels.defaultVisible.*` only affects first-launch visibility, and every open path reaches Dockview unconditionally. After this card, a panel whose flag resolves to false can't be opened, isn't offered anywhere, and is closed if the flag flips while it's open. Spec: [[spec-experience-modes]] § 4.2.

### Scope
- `PanelMeta` (`src/shared/panels.ts`) gains `featureKey?: keyof SettingsSchema` (a boolean setting) and `minTier` for documentation and tests.
  - kanban → `kanban.enabled`, wiki → `wiki.enabled`, artifact → `artifacts.enabled`
  - editor / terminal / git / preview / agents / insights / media / wellbeing / ouro / widget → `panels.enabled.<id>` (keys added in WS24-1)
  - chat / explorer / markdown / settings → no `featureKey` (always available)
- Layout store (`src/renderer/src/stores/layout.ts`): add `isPanelAvailable(id)`, which resolves the base kind from `<kind>:<subid>` ids. Guard the open chokepoints: `togglePanel`, `ensurePanel`, `addInstancePanel`, `openWidgetPanel`. A guarded call is a no-op plus a toast ("Git is turned off in this mode — enable it in Settings").
- Filter the offers:
  - the view/focus command seeds in `usePanelCommands.ts`
  - the add-tab menu
  - preset application: skip unavailable panels and let the topology collapse the empty slot
  - layout snapshot restore: drop unavailable panels
- **Close on disable:** watch the resolved flags. When one flips to false, close the open panels of that kind and drop them from both the `chat` and `editor` mode snapshots.
- Renderer entry points outside the layout store that open panels directly (e.g. `kleron_open_doc` / `kleron_open_card` handlers, file-open routing into Editor) must go through the guard. Grep for direct `addPanel` calls, and route file opens to Markdown/preview when Editor is unavailable.
- Extend the WS24-1 governance test: every non-internal `PANEL_METADATA` entry either has a `featureKey` with a tier or is explicitly always-available.

### Tests
- `isPanelAvailable` for plain ids, `<kind>:<subid>` ids, and widget ids.
- Preset application with unavailable panels (no orphan groups).
- Snapshot restore dropping unavailable panels.

### Verify
- Set `panels.enabled.git=false` in settings.json: Git disappears from the palette and add-tab menu, and an open Git panel closes. Set it back to true and Git is offered again.
- Verify in the live app with screenshots. `npm run lint && npm run typecheck` + vitest green.

### Parallelization
Can run in parallel with WS24-3 and WS24-4, **but** WS24-3 also edits `layout.ts` (`setWorkspaceMode`, `openConversationPanel`). Coordinate or serialize if both are in flight.

### Lifecycle / sign-off
Push → in-review. Needs human GUI verification.

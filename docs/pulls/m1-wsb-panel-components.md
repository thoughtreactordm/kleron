# Build PanelHost, PanelSlot, PanelTab components

**Branch:** `m1/wsb-panel-components`
**Card:** https://www.notion.so/344735a359b281869249e9740c3a12f0
**Phase:** M1 — The Pivot (WS-B: Panel Foundation)

## Summary

Builds the three core layout components that form the visual panel system: a flexbox host that arranges slot regions, a tabbed slot container that drives tab switching and cross-slot drag-and-drop, and an individual tab header component.

- **`PanelHost.vue`** — Root layout component using CSS Flexbox. Renders up to four named regions (left 240px, center flex-grow, right 280px, bottom 240px) driven entirely by `useLayoutStore` state. Left, right, and bottom regions are conditionally rendered when their slot has panels; the bottom region switches between full height and 2rem (tab-strip-only) when collapsed. All sizing is reactive to preset switches.
- **`PanelSlot.vue`** — Tabbed panel container for a single slot. Reads `panels`, `activePanel`, and `collapsed` from `layout.slots[slotId]` via `computed()`, rendering one `PanelTab` per panel. Tab click calls `layout.setActiveTab()`; close button calls `layout.setPanelOpen(false)`. Acts as an HTML5 drop target: `dragover`/`drop` handlers read `application/panel-id` and `application/panel-slot` from `dataTransfer` and call `layout.movePanel()`. Center slot ignores drops. Bottom slot renders a collapse/expand toggle button.
- **`PanelTab.vue`** — Individual draggable tab header. Renders a `UIcon`, title text, and a conditionally shown close button. Sets `draggable="true"` and encodes `panelId` + `slotId` in `dragstart` data so the drop target can identify the source. Active tab receives a 2px bottom box-shadow underline; inactive tabs use `bg-elevated` with hover accent, matching the established allurbase dockview tab visual language.
- **`PanelMeta` + `PANEL_METADATA` (`shared/panels.ts`)** — Adds a component-free metadata descriptor type and a record covering all six panel types (chat, explorer, terminal, timeline, git, markdown) with canonical title, icon, defaultSlot, and closeable values. Safe to import from shared since it carries no Vue runtime references.
- **`layout.movePanel` action** — New `movePanel(fromSlot, toSlot, panelId)` action added to `useLayoutStore`. Guards the center slot, then delegates to `setPanelOpen` to remove from source and open in target.

## Files Changed

- `src/renderer/src/components/layout/PanelHost.vue` — New file: flexbox layout host, conditional slot regions, collapsed-bottom height class
- `src/renderer/src/components/layout/PanelSlot.vue` — New file: tabbed slot container, drag-drop handlers, collapse toggle
- `src/renderer/src/components/layout/PanelTab.vue` — New file: draggable tab header with icon, title, close button
- `src/shared/panels.ts` — Added `PanelMeta` interface and `PANEL_METADATA` record for all six panel types
- `src/renderer/src/stores/layout.ts` — Added `movePanel(fromSlot, toSlot, panelId)` action

## Test Plan

- [ ] Mount `PanelHost` — verify four regions render: left (Explorer tab), center (Chat tab), right (Terminal + Timeline tabs), bottom absent for Building preset
- [ ] Switch preset to Planning via `layout.applyPreset('Planning')` — verify left stays, right shows Markdown + Timeline, bottom appears with Terminal (collapsed)
- [ ] Switch preset to Debugging — verify bottom becomes visible with Timeline tab, right shows only Terminal
- [ ] Click an inactive tab in the right slot — verify the active panel body switches to the clicked panel
- [ ] Click the close button on a tab (e.g., Timeline in right slot) — verify the tab disappears and another panel becomes active
- [ ] Attempt to close the Chat tab — verify the close button is absent (closeable: false)
- [ ] Drag the Terminal tab from the right slot and drop it onto the bottom slot — verify Terminal moves to bottom and is removed from right
- [ ] Drag a panel tab and drop it onto the center slot — verify the drop is ignored (center is immutable)
- [ ] Collapse the bottom slot via its chevron button — verify the bottom region shrinks to tab-strip height and the panel body hides
- [ ] Re-expand the bottom slot — verify the body reappears at full height
- [ ] Run `npm run build` — must complete without TypeScript or build errors

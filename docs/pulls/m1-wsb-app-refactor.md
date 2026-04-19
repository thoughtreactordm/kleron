# Refactor App.vue to use PanelHost instead of CSS Grid

**Branch:** `m1/wsb-app-refactor`
**Card:** https://www.notion.so/344735a359b281d28d2bd39bdbad68f0
**Phase:** M1 — The Pivot

## Summary

Replace the CSS Grid layout engine in App.vue with a dockview-powered PanelHost, giving the app fully resizable, drag-and-drop panel docking with tab stacking and edge splitting.

- **CSS Grid removal** — Removed the entire `mainGridStyle` computed, resize handlers (`onMouseMove`/`onMouseUp`/`activeResize`), `terminalIsActive` tracking, and hardcoded `<FileExplorer>`/`<TerminalPaneGroup>`/`<TimelinePanel>`/`<ResizeHandle>` template elements from App.vue. Replaced with a single `<PanelHost />` component rendered when a project is open; `<RouterView />` is retained for `/welcome` and `/settings`.
- **Dockview integration** — PanelHost.vue rewritten to use `<DockviewVue>` with an exhaustive Nuxt UI theme bridge (every `--dv-*` CSS variable mapped to `--ui-*` semantic tokens), OS accent color lockout for Electron/Windows, and a tab state matrix (underlines, hover, focus, drag states) ported from the WS-A spike.
- **Layout store rewrite** — Replaced the SlotMap/SlotState model with dockview-native preset builders (`Planning`/`Building`/`Debugging`/`Review`) that programmatically add panels via `api.addPanel()`. Layout auto-persists to localStorage with debounced saves and restores on mount via `api.fromJSON()`.
- **Chat panel locking** — Chat group set to `locked='no-drop-target'` (prevents drop-in and drag-out) with `header.hidden=true` (no tab strip). An `onWillDragPanel` guard provides belt-and-suspenders drag prevention. All flags survive dockview serialization round-trips.
- **Dead code removal** — Deleted PanelSlot.vue and PanelTab.vue (superseded by dockview internals). Removed `useCodeStore`, `useReviewBridge`, editor font watchers, `onSettingsOpenFile` handler, and `handleCloseTab` from App.vue. PanelPlaceholder.vue created as a generic body component reading from PANEL_METADATA.
- **Settings schema update** — Changed `layout.customLayouts` type from the old SlotMap shape to `Record<string, any>` for dockview serialization JSON.

## Files Changed

- `src/renderer/src/App.vue` — Replaced CSS Grid with PanelHost; removed grid/resize/Monaco-era code; added layout store hydration and simple `contentStyle` positioning
- `src/renderer/src/components/layout/PanelHost.vue` — Complete rewrite: DockviewVue with allurbase theme bridge, debounced auto-persist, chat drag guard
- `src/renderer/src/components/layout/PanelPlaceholder.vue` — New generic panel body reading icon/title from PANEL_METADATA
- `src/renderer/src/components/layout/PanelSlot.vue` — Deleted (superseded by dockview groups)
- `src/renderer/src/components/layout/PanelTab.vue` — Deleted (superseded by dockview tabs)
- `src/renderer/src/stores/layout.ts` — Rewritten: dockviewApi shallowRef, preset builders, localStorage persistence, lockChatGroup helper
- `src/shared/settings/schema.ts` — Updated `layout.customLayouts` type for dockview JSON

## Test Plan

- [ ] Verify App.vue renders PanelHost as its primary content area when a project is open
- [ ] Verify no hardcoded panel positioning remains in App.vue (no grid-area, no ResizeHandle, no direct FileExplorer/Terminal/Timeline)
- [ ] Verify CSS Grid layout for explorer/terminal/main is fully removed
- [ ] Verify the app renders correctly with PanelHost showing placeholder panels
- [ ] Verify the header bar (TopMenu) renders without regression
- [ ] Verify panels can be resized by dragging sashes between them
- [ ] Verify panels can be stacked as tabs by dropping onto another panel's tab bar
- [ ] Verify panels can be split by dropping onto the edge of another panel
- [ ] Verify the chat panel cannot be dragged, closed, or receive drops
- [ ] Verify the chat panel has no tab strip
- [ ] Verify layout persists across page reloads (localStorage)
- [ ] Verify build passes cleanly with zero TypeScript errors

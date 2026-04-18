# Test layout serialization/deserialization

**Branch:** `m1/wsa-spike-serialization`
**Card:** https://www.notion.so/344735a359b2814aab11f8f48a500b55
**Phase:** M1 — The Pivot (WS-A: Panel Spike)

## Summary

Verifies that dockview's native `toJSON()` / `fromJSON()` API can round-trip the full layout state — panel positions, split ratios, and tab order — establishing the mechanism for preset save/load and per-project persistence via the settings service.

- **Serialization (`api.toJSON()`)** — `saveLayout()` calls `api.toJSON()`, stores the resulting `SerializedDockview` object in a Vue ref, and persists it to `localStorage` under `spike-layout-v1`. The JSON inspector (Show JSON button) reveals the full serialized shape inline so the format is observable without a devtools detour.
- **Deserialization (`api.fromJSON()`)** — `restoreLayout()` calls `api.fromJSON(savedLayout.value)` to rebuild the exact layout. On mount, `onReady` checks `localStorage` and auto-restores if a saved state exists — simulating per-project persistence on project open.
- **Reset** — `resetLayout()` calls `api.clear()` then re-seeds the default 3+1-tab layout via `addDefaultPanels()`, clearing the persisted state from `localStorage`.
- **`shallowRef` for `DockviewApi`** — Storing the API instance in `shallowRef` instead of `ref` prevents Vue's deep reactive proxy from wrapping the class instance, which would break the type signature and cause TS errors at the `fromJSON`/`toJSON` call sites.
- **Format documented** — The Notion card was updated with the full `SerializedDockview` shape, key encoding details (split ratios in `grid.root` branch nodes, tab order in leaf `views` arrays, tab stacking via `activeId`), and the recommended M1 persistence path (`settings.json` under a `layout.<presetName>` key).

## Files Changed

- `src/renderer/src/components/layout/SpikeHost.vue` — Added serialization toolbar (Save / Restore / Reset / Show JSON buttons), JSON inspector pane, `shallowRef`-backed `dockApi`, auto-restore logic in `onReady`, and `saveLayout` / `restoreLayout` / `resetLayout` functions.

> Files from the M1-2 spike (package.json, router.ts, spike-panels/\*, main.css, SpikePanelBody.vue) are unchanged in this card — see `docs/pulls/m1-wsa-spike-poc.md`.

## Test Plan

- [ ] Navigate to `/spike/panels`; verify the serialization toolbar renders above the dockview surface with Save, Restore, Reset, and Show JSON buttons.
- [ ] Drag panels to a non-default arrangement, click **Save**; verify status line updates and the Show JSON button is enabled.
- [ ] Click **Show JSON**; verify the JSON pane expands and shows a valid `SerializedDockview` object with `grid`, `panels`, and `activeGroup` keys.
- [ ] Click **Restore**; verify the layout snaps back to the state captured at Save time, including panel sizes, split ratios, and tab order.
- [ ] Drag the Timeline tab out of the Terminal group, click **Save**, then click **Restore**; verify tab stacking round-trips correctly (Timeline returns to its saved position in the Terminal group).
- [ ] Reload the page (`Ctrl+R`); verify the layout auto-restores from localStorage without pressing Restore.
- [ ] Click **Reset**; verify the layout returns to the default 3-panel arrangement (Explorer / Chat / Terminal + Timeline stacked), the JSON pane closes, and localStorage is cleared (subsequent reload shows the default layout).
- [ ] `npm run typecheck` passes with no errors in SpikeHost.vue.
- [ ] `npm run build` succeeds.

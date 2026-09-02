---
taskId: 01KV8HJ6WXFV2J0GDFCARVQ84M
title: Preset save drops Dockview edge groups (bug)
status: in-progress
priority: high
labels:
  - renderer
  - dockview
  - layout
  - bug
workstream: WS9
workstreamId: WS9-1
effort: high
order: 0
created: '2026-06-16T15:42:24.157Z'
updated: '2026-09-02T16:29:51.877Z'
---
**Agent:** _tbd_ (effort: high) · User-saved presets lose outer/edge-docked panels on restore; edge groups vanish, leaving an orphan empty container.

**Goal:** Fix serialize/deserialize so edge groups (top/bottom/left/right) survive `api.toJSON()` → storage → `api.fromJSON()` round-trip; eliminate the orphan empty container.

### Scope
- `src/renderer/src/stores/layout.ts:332-343` — `saveCustomPreset()` calls `api.toJSON()` then stores in settings; check whether edge groups are serialized.
- `src/renderer/src/stores/layout.ts:317-330` — `applyCustomPreset()` calls `api.fromJSON(layout)`; verify edge-group state is reconstructed.
- Inspect Dockview `SerializedDockview` for edge-group serialization; `pinToEdge()` at `:469` / `addEdgeGroup()` at `:479`.
- Repro: save a layout with a left-pinned panel, restore, confirm edge group + panel survive and no empty orphan remains.

### Verify
- Save custom preset with edge-docked panel (each side); restore → panel present, no orphan container.
- No console errors during serialize/deserialize.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Blocks the preset rework (Item 4). Push → in-review. Context: [[pre-1-0-backlog-triage]].

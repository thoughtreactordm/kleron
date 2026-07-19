---
taskId: 01KV8HRSHZGKM5RG6HXPYN6Q1R
title: 'Editor split view (within-panel, VS Code-like)'
status: backlog
priority: medium
labels:
  - editor
  - renderer
  - monaco
  - ui
workstream: WS8
workstreamId: WS8-3
dependsOn:
  - 01KV8HHRE6H599GQT4WXHY4T8J
effort: medium
order: 30
created: '2026-06-16T15:45:59.870Z'
updated: '2026-06-16T15:45:59.870Z'
---
**Agent:** _tbd_ (effort: medium) · VS Code-style side-by-side editor panes within a single EditorPanel.

**Goal:** Open two+ files side-by-side *within* one EditorPanel (multi-instance panels live in the Multi-Panel workstream). Within-panel split only.

### Scope
- `src/renderer/src/components/panels/EditorPanel.vue:1-86` — wrap tab content in a draggable two-pane splitter; track active pane + selected tab per pane.
- `src/renderer/src/stores/code.ts:27-122` — per-pane tab lists (vs flat `tabs[]`); pane layout (orientation + weights).
- `src/renderer/src/components/code/CodeTab.vue:275-352` — editor lifecycle already per-tab; no change.
- New `SplitViewContainer.vue` — pane focus, layout serialization, resize. Split/unsplit/swap commands (palette + tab-bar context menu).
- Persist layout (active pane + split + weights) to the code store.

### Verify
- Ctrl+\ (or palette) splits; divider resizes; drag tab between panes; closing last tab collapses pane; layout/focus persist across reload.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on the Monaco polish card. Push → in-review. Context: [[pre-1-0-backlog-triage]].

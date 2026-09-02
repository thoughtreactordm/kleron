---
taskId: 01KV8HS1BZ6TQP67QGHWT80HBH
title: Rework default layout presets (5 new replace the 4)
status: in-progress
priority: medium
labels:
  - renderer
  - dockview
  - layout
  - ui
workstream: WS9
workstreamId: WS9-7
dependsOn:
  - 01KV8HJ6WXFV2J0GDFCARVQ84M
effort: high
order: 0
created: '2026-06-16T15:46:07.871Z'
updated: '2026-09-02T16:50:36.665Z'
---
**Agent:** _tbd_ (effort: high) · Replace the 4 presets (Planning/Building/Debugging/Review) with 5 new ones using edge groups.

**Goal:** Implement 5 preset builders (left edge group = "L"):
1. **Orchestration / PM** — L: Explorer · Wiki; center Chat; 2nd panel [Kanban · Agents].
2. **Minimal / Zen** — center Chat; collapsed L Explorer.
3. **Writing** — L Explorer (collapsed); Chat; 2nd Wiki. (No Markdown panel.)
4. **Designer** — L Explorer · Git · Agents; Chat; 2nd **split** → [Preview · Editor · Terminal] | Insights.
5. **Agentic** — L Explorer · Agents · Git; Chat; 2nd [Terminal · Editor · Kanban].

### Scope
- `src/renderer/src/stores/layout.ts:32-33` — update `LayoutPresetName` + `BUILT_IN_PRESETS`.
- `src/renderer/src/stores/layout.ts:116-261` — rewrite `buildPreset()` cases (remove 4, add 5); use `addEdgeGroup()` (`:479`) for edge rails.
- Update any preset-name selector UI (header/settings).

### Verify
- Each preset builds without error; panels in correct groups/edges; persists after reload; switching presets is stable.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on the edge-group persistence fix. Push → in-review. Context: [[pre-1-0-backlog-triage]].

---
taskId: 01KV8HN6Q4FN9SW00FSW32W4F3
title: Model selector upgrade (shared UPopover + command palette)
status: in-review
priority: medium
labels:
  - feature
  - ui
  - model-picker
  - nuxt-ui
workstream: WS11
workstreamId: WS11-5
effort: medium
order: 9
created: '2026-06-16T15:44:02.276Z'
updated: '2026-07-19T15:42:20.886Z'
---
**Agent:** _tbd_ (effort: medium) · Replace all model/agent pickers with a shared UPopover + command-palette component (grouped by provider, capability badges).

**Goal:** Consolidate scattered pickers into one shared component: command-palette search, grouped by provider (Claude/OpenAI-Codex/Cursor/Pi/Ollama + KRA providers), capability badges (vision/tools/effort), availability status. Pairs with the KRA provider expansion.

### Scope
- Create `src/renderer/src/components/shared/AgentSelector.vue` — props `selectedId`, `onSelect`, `disabled`; grouped + sorted; capability badges; availability (✓ / ⚠ not installed); Cmd/Ctrl-K search.
- Replace usages: `src/renderer/src/components/chat/AgentSelectorBar.vue:230-277`; `src/renderer/src/components/panels/kanban/KanbanSwarmDialog.vue:14-22`; settings pickers in `SettingsChat.vue` + `SettingsPiAgent.vue`.
- Source: `src/renderer/src/composables/useAgentConfig.ts:246-275`; capability metadata `src/shared/modelCapabilities.ts` (verify completeness).

### Verify
- All picker sites use the shared component; badges + availability correct; palette search works; no visual regressions.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
None (coordinate visually with KRA provider list). Push → in-review. Context: [[pre-1-0-backlog-triage]].

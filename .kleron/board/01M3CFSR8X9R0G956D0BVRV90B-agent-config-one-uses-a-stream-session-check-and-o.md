---
taskId: 01M3CFSR8X9R0G956D0BVRV90B
title: >-
  agent config: one "uses a stream session" check and one Antigravity
  model-loading trigger
status: in-review
priority: medium
labels:
  - agents
  - dry
  - renderer
  - antigravity
workstream: WS25
workstreamId: WS25-13
effort: medium
order: 21
created: '2026-09-25T14:34:06.481Z'
updated: '2026-09-25T20:51:26.897Z'
---
Agent-routing logic is copied across components and has started to diverge.

## 1. "Does this agent use a stream session?" is decided in 4 places

- `useKickoff.ts:565-567` and `:965-967`
- `panels/chat/Chat.vue:751-753` (`usesStreamSession`)
- `ComposerControlsCluster.vue:312-314` (`onStreamPipeline`)

The Antigravity clause was patched into each copy. The two `useKickoff` copies don't have the http-agentic or Codex resume-exec branches the other two have.

**First, confirm whether that difference is intentional.** Then export one `usesStreamSession(agent, settings)` next to `adapterOf` in `useAgentConfig.ts`. `resumeSessionFor`'s doc (`useAgentConfig.ts:410-412`) already asks for exactly one copy.

## 2. The Antigravity model-loading call is repeated at 11 sites

`ensureModelsLoaded()` is called from:
- `CommandPalette.vue` (4×)
- `shared/AgentSelector.vue:212`
- `SpecToolbar.vue:121-129`
- `KanbanCardEditor.vue:318-321`
- `KanbanCardPopover.vue:367-373`
- `stores/chat.ts:597-599,2753-2755,2877-2879`

Any new picker that forgets the call silently hides Google models.

`useAgentConfig` (`:436`) already owns `useAntigravityModels()`. Trigger the load lazily there on first read, and add an `ensureModelsForAgent(agentId)` to `useAntigravityModels.ts` for the store's three call sites.

## 3. The Antigravity agent object is written out twice

`useAgentConfig.ts:370-386` (`buildAntigravityAgents`) and `:477-494` (the `getAgentById` fallback) build the same 12-field object. Make the fallback return `buildAntigravityAgents([{ key: modelKey, displayName: modelKey }])[0]`.

## Verification

`npx vitest run src/renderer/src/composables`, then `npm run lint && npm run typecheck`. Live:
- Each picker still lists Google models on first open.
- Antigravity, Claude stream, Codex and an http-agentic agent each start through the right path from chat, spec kickoff and card kickoff.

Report: findings S6, C4/S8, S5.

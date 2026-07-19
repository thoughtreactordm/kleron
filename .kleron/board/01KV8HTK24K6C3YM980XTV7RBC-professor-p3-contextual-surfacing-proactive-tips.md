---
taskId: 01KV8HTK24K6C3YM980XTV7RBC
title: Professor P3 — contextual surfacing + proactive tips
status: in-review
priority: medium
labels:
  - professor
  - contextual
  - ux
workstream: WS5
workstreamId: WS5-3
dependsOn:
  - 01KV8HPMV7EZ8KFTR1FXVMSDAX
effort: high
order: 2
created: '2026-06-16T15:46:58.755Z'
updated: '2026-06-18T16:47:55.393Z'
---
**Agent:** _tbd_ (effort: high) · Lessons resurface when related code/topic is touched; proactive tips during work.

**Goal:** Wire lessons into ambient context so they reappear just-in-time (e.g. a `.vue`-related lesson when opening a `.vue` file). Surface as subtle toast/banner or pinned context card (non-blocking). Agents can request contextual lessons via MCP.

### Scope
- `ProfessorService.ts` (extend) — `findContextualLessons({fileExt?, command?, topic?})` (tag/content match, confidence-gated, top N).
- New `src/renderer/src/composables/useProfessorContext.ts` — listen to editor/terminal events; on change, fetch matches → emit context cards/toasts.
- `KleronMcpService.ts` (extend) — `kleron_professor_contextual_tips` (agent passes context → top 3 matches + confidence).
- `ProfessorPanel.vue` (extend) — Contextual Tips section (recent + dismiss + "why this tip?").
- Toast styling: subtle, auto-dismiss, manual close; logged to the panel.

### Verify
- Tagged lesson surfaces when matching file opened (toast + card + panel); dismiss keeps it in panel; agent tool returns matches; low-confidence suppressed.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on Professor P1. Integrates with existing context-card infra. Push → in-review. Context: [[pre-1-0-backlog-triage]].

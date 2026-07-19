---
taskId: 01KVEQWH32YRCWWTBF30CMVSHK
title: 'Professor reinforcement: recording nudge + standing directive'
status: in-review
priority: medium
labels:
  - professor
  - agent-orchestration
workstream: WS5
workstreamId: WS5-5
agent: claude-opus-4.8
effort: high
order: 4
created: '2026-06-19T01:28:20.321Z'
updated: '2026-06-19T01:50:58.146Z'
---
## Problem

Professor can **recall** approved lessons (`<professor_guidance>` is injected into every agent system prompt) but nothing **drives recording**. Agents almost never call `kleron_professor_record_lesson`, so the store stays empty and recall never has anything to surface. Two concrete gaps:

- Recording is purely pull-based — tool descriptions are passive, nothing triggers the agent to record.
- The 3 Professor read tools (`professorListLessons`, `professorContextualTips`, `professorReviewStatus`) set `appendNudge: true`, but that flag appends the **Kanban** `lifecycleNudge()` — there is no Professor nudge anywhere.

Fix mirrors what makes the Kanban lifecycle stick: a standing system-prompt directive (drives from turn one) + a recurring nudge (stays salient deep in transcripts). The existing pending→approval gate protects against noise.

## Scope (A + B)

**B — Standing directive** in `buildSystemPrompt` (`session.ts` ~248): always-present line telling the agent to record corrections/durable learnings *as they happen*, gated on `kleronGate && professor.reinforcement.enabled`, folded into the existing `professor.enabled` block after the guidance block.

**A — Professor nudge** in `kleronTools.ts`:
- New `appendProfessorNudge?: boolean` on `KleronTool`; new `professorNudge()` (gated on both `professor.enabled` + `professor.reinforcement.enabled`, surfaces a live `(N awaiting approval)` pending count via `listLessons`, try/catch → bare reminder).
- Shared `nudgeBlocks(tool, conversationId): string[]` composer used by **both** dispatch paths (`dispatchKleronTool` + `KleronMcpService.registerKleronTool`/`toCallToolResult`), so a tool can carry the kanban nudge, the Professor nudge, or both.
- Switch the 3 read tools to `appendProfessorNudge: true`; add `appendProfessorNudge: true` to `reportProgress` (keep its `appendNudge: true` — recurring beacon).

**New setting** `professor.reinforcement.enabled` (default true): schema (`types.ts`), defaults (`defaults.ts`), and a `SettingsProfessor.vue` toggle (disabled when `!professorEnabled`). Gates both A and B; read directly via `safeBool` — no new gate-input field.

## Files
- `src/shared/settings/types.ts`, `src/shared/settings/defaults.ts`
- `src/renderer/src/components/settings/SettingsProfessor.vue`
- `src/main/adapters/http-agentic/tools/kleronTools.ts`
- `src/main/services/KleronMcpService.ts`
- `src/main/adapters/http-agentic/session.ts`

## Watch-outs
- `toCallToolResult` signature change (`nudge?: string` → `nudges: string[] = []`) — grep all call sites; the `[Kleron lifecycle]` prefix relocates into `nudgeBlocks` but output stays byte-identical for kanban tools (note in PR).
- Only `reportProgress` emits both nudges; it's low-frequency, acceptable.

## Acceptance
- `npm run lint && npm run typecheck` clean.
- Directive present from turn one when both settings on; disappears when `professor.reinforcement.enabled` off (guidance block unaffected).
- Professor read tools / `reportProgress` emit a `[Professor]` block with pending count; kanban reads emit only `[Kleron lifecycle]`.
- End-to-end: correcting the agent leads to an unprompted `record_lesson`; approved lesson surfaces in `<professor_guidance>` next run.
